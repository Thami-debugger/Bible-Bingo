import { useEffect, useState, useCallback, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { socket } from '../socket';

const API_BASE_URL = import.meta.env.VITE_SERVER_URL
  || (import.meta.env.DEV
    ? `http://${window.location.hostname}:3001`
    : window.location.origin);

export default function Host() {
  const { roomCode } = useParams();
  const navigate = useNavigate();

  const [players, setPlayers] = useState([]);
  const [status, setStatus] = useState('waiting'); // 'waiting' | 'playing' | 'finished'
  const [currentVerse, setCurrentVerse] = useState(null); // { reference, book, chapter, verseNum, text }
  const [verseRevealed, setVerseRevealed] = useState(false);
  const [calledVerses, setCalledVerses] = useState([]);
  const [expandedVerse, setExpandedVerse] = useState(null);
  const [error, setError] = useState('');
  const [winner, setWinner] = useState(null);
  const [calledCount, setCalledCount] = useState(0);
  const [totalCount, setTotalCount] = useState(0);
  const [connected, setConnected] = useState(socket.connected);

  // Drill-down state
  const [versesIndex, setVersesIndex] = useState([]);
  const [selectedBook, setSelectedBook] = useState(null);
  const [selectedChapter, setSelectedChapter] = useState(null);
  const [pendingVerse, setPendingVerse] = useState(null);

  const qrDataUrl = sessionStorage.getItem('qrDataUrl');
  const joinUrl   = sessionStorage.getItem('joinUrl');

  const showError = useCallback((msg) => {
    setError(msg);
    setTimeout(() => setError(''), 5000);
  }, []);

  useEffect(() => {
    // Ensure connected; on reconnect re-claim host role
    function onConnect() {
      setConnected(true);
      socket.emit('reconnect-host', { roomCode });
    }
    function onDisconnect() {
      setConnected(false);
    }

    if (!socket.connected) {
      socket.connect();
    } else {
      // Already connected — still re-claim host so server has our current socket.id
      socket.emit('reconnect-host', { roomCode });
    }

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);

    socket.on('host-reconnected', ({ players: p, status: s }) => {
      setPlayers(p);
      if (s === 'playing') setStatus('playing');
      if (s === 'finished') setStatus('finished');
    });

    socket.on('players-updated', ({ players }) => setPlayers(players));

    socket.on('room-error', ({ message }) => showError(message));

    socket.on('game-started-host', () => {
      setStatus('playing');
      setCalledVerses([]);
      setCurrentVerse(null);
      setVerseRevealed(false);
      setPendingVerse(null);
      setSelectedBook(null);
      setSelectedChapter(null);
      // Load verse index for the drill-down selector
      fetch(`${API_BASE_URL}/api/verses-index`)
        .then(r => r.json())
        .then(data => setVersesIndex(data))
        .catch(() => {});
    });

    socket.on('verse-called', ({ verse, calledCount, totalCount }) => {
      setCurrentVerse(verse);
      setVerseRevealed(false);
      setCalledVerses(prev => [verse, ...prev]);
      setCalledCount(calledCount);
      setTotalCount(totalCount);
    });

    socket.on('game-over', ({ winner }) => {
      setWinner(winner);
      setStatus('finished');
    });

    socket.on('room-closed', () => navigate('/'));

    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('host-reconnected');
      socket.off('players-updated');
      socket.off('room-error');
      socket.off('game-started-host');
      socket.off('verse-called');
      socket.off('game-over');
      socket.off('room-closed');
    };
  }, [navigate, showError, roomCode]);

  // ── Drill-down derived data ──────────────────────────────────────────────
  const calledIdsSet = useMemo(() => new Set(calledVerses.map(v => v.id)), [calledVerses]);
  const availableBooks = useMemo(() => [...new Set(versesIndex.map(v => v.book))].sort(), [versesIndex]);
  const availableChapters = useMemo(() => {
    if (!selectedBook) return [];
    return [...new Set(versesIndex.filter(v => v.book === selectedBook).map(v => v.chapter))].sort((a, b) => a - b);
  }, [versesIndex, selectedBook]);
  const availableVerses = useMemo(() => {
    if (!selectedBook || selectedChapter == null) return [];
    return versesIndex.filter(v => v.book === selectedBook && v.chapter === selectedChapter).sort((a, b) => a.verse - b.verse);
  }, [versesIndex, selectedBook, selectedChapter]);

  function startGame() {
    socket.emit('start-game', { roomCode });
  }

  function callSelectedVerse() {
    if (!pendingVerse) return;
    socket.emit('call-specific-verse', { roomCode, verseId: pendingVerse.id });
    setPendingVerse(null);
    setSelectedBook(null);
    setSelectedChapter(null);
  }

  function revealVerse() {
    setVerseRevealed(true);
    socket.emit('reveal-verse', { roomCode });
  }

  function resetGame() {
    setStatus('waiting');
    setCurrentVerse(null);
    setVerseRevealed(false);
    setCalledVerses([]);
    setWinner(null);
    setPendingVerse(null);
    setSelectedBook(null);
    setSelectedChapter(null);
    socket.emit('reset-game', { roomCode });
  }

  return (
    <div className="page">
      {/* Header */}
      <div style={{ textAlign: 'center', marginBottom: '1.5rem' }}>
        <div style={{ color: 'var(--gold)', fontSize: '1.6rem', fontFamily: 'Cinzel, serif', fontWeight: 700 }}>
          ✝ Bible Bingo
        </div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.75rem', marginTop: '0.5rem' }}>
          <span className="badge badge-gold">HOST</span>
          <span style={{ fontFamily: 'Cinzel, serif', fontSize: '1.3rem', color: 'var(--gold)', letterSpacing: '0.12em' }}>
            {roomCode}
          </span>
          <span style={{ fontSize: '0.78rem', color: connected ? 'var(--green2)' : 'var(--red)', display: 'flex', alignItems: 'center', gap: '4px' }}>
            <span style={{ width: 8, height: 8, borderRadius: '50%', background: connected ? 'var(--green2)' : 'var(--red)', display: 'inline-block' }} />
            {connected ? 'Connected' : 'Reconnecting…'}
          </span>
        </div>
      </div>

      {error && <div className="alert alert-error" style={{ maxWidth: 920, width: '100%', marginBottom: '1rem' }}>{error}</div>}

      <div className="host-layout">
        {/* ── Left column ── */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>

          {/* QR / Join */}
          <div className="card">
            <div className="section-title">Scan to Join</div>
            {qrDataUrl ? (
              <div className="qr-box">
                <img src={qrDataUrl} alt="Join QR Code" />
                <div className="qr-url">{joinUrl}</div>
              </div>
            ) : (
              <div style={{ textAlign: 'center', color: 'var(--muted)' }}>
                QR not available — share the code manually
              </div>
            )}
            <div className="room-code-display" style={{ marginTop: '1rem' }}>
              <div className="label">Room Code</div>
              <div className="code">{roomCode}</div>
            </div>
          </div>

          {/* Players */}
          <div className="card">
            <div className="section-title">
              <span className="waiting-pulse" />
              Players ({players.length})
            </div>
            {players.length === 0 ? (
              <p style={{ color: 'var(--muted)', fontSize: '0.9rem' }}>
                Waiting for players to join…
              </p>
            ) : (
              <ul className="player-list">
                {players.map((name, i) => <li key={i}>{name}</li>)}
              </ul>
            )}
          </div>
        </div>

        {/* ── Right column ── */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>

          {/* Waiting: start button */}
          {status === 'waiting' && (
            <div className="card">
              <div className="section-title">Game Controls</div>
              <button className="btn btn-gold btn-full" onClick={startGame}>
                ▶ Start Game {players.length > 0 ? `(${players.length} player${players.length !== 1 ? 's' : ''})` : '(solo)'}
              </button>
            </div>
          )}

          {/* Playing: drill-down verse selector */}
          {status === 'playing' && (
            <>
              <div className="card">
                <div className="section-title">📖 Select a Verse to Call</div>

                {/* Breadcrumb */}
                <div className="drill-breadcrumb">
                  <span className={!selectedBook ? 'active' : 'link'}
                    onClick={() => { setSelectedBook(null); setSelectedChapter(null); setPendingVerse(null); }}>
                    Books
                  </span>
                  {selectedBook && <>
                    <span className="sep">›</span>
                    <span className={selectedChapter == null ? 'active' : 'link'}
                      onClick={() => { setSelectedChapter(null); setPendingVerse(null); }}>
                      {selectedBook}
                    </span>
                  </>}
                  {selectedChapter != null && <>
                    <span className="sep">›</span>
                    <span className="active">Chapter {selectedChapter}</span>
                  </>}
                </div>

                {/* Step 1 – Books */}
                {!selectedBook && (
                  <div className="drill-grid">
                    {availableBooks.length === 0
                      ? <p style={{ color: 'var(--muted)', fontSize: '0.85rem' }}>Loading verses…</p>
                      : availableBooks.map(book => (
                          <button key={book} className="drill-btn"
                            onClick={() => { setSelectedBook(book); setSelectedChapter(null); setPendingVerse(null); }}>
                            {book}
                          </button>
                        ))
                    }
                  </div>
                )}

                {/* Step 2 – Chapters */}
                {selectedBook && selectedChapter == null && (
                  <div className="drill-grid small">
                    {availableChapters.map(ch => {
                      const allCalled = versesIndex
                        .filter(v => v.book === selectedBook && v.chapter === ch)
                        .every(v => calledIdsSet.has(v.id));
                      return (
                        <button key={ch} className={`drill-btn${allCalled ? ' exhausted' : ''}`}
                          disabled={allCalled}
                          onClick={() => !allCalled && setSelectedChapter(ch)}>
                          Ch.{ch}
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Step 3 – Verses */}
                {selectedBook && selectedChapter != null && (
                  <div className="drill-grid small">
                    {availableVerses.map(v => {
                      const isCalled = calledIdsSet.has(v.id);
                      const isSel = pendingVerse?.id === v.id;
                      return (
                        <button key={v.id}
                          className={`drill-btn${isCalled ? ' exhausted' : ''}${isSel ? ' selected' : ''}`}
                          disabled={isCalled}
                          title={isCalled ? 'Already called' : v.reference}
                          onClick={() => !isCalled && setPendingVerse(isSel ? null : v)}>
                          V.{v.verse}
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Preview + call button */}
                {pendingVerse && (
                  <div style={{ marginTop: '1rem' }}>
                    <div className="verse-callout" style={{ padding: '0.75rem 1rem', marginBottom: '0.75rem' }}>
                      <div className="ref" style={{ fontSize: '1.35rem' }}>{pendingVerse.reference}</div>
                      <div style={{ fontSize: '0.8rem', color: 'var(--muted)', marginTop: '0.2rem' }}>
                        {pendingVerse.book} · Chapter {pendingVerse.chapter} · Verse {pendingVerse.verse}
                      </div>
                    </div>
                    <button className="btn btn-gold btn-full" onClick={callSelectedVerse}>
                      📢 Call {pendingVerse.reference}
                    </button>
                  </div>
                )}
              </div>

              {/* Current verse + reveal */}
              {currentVerse && (
                <div className="verse-callout fade-in">
                  <div style={{ fontSize: '0.72rem', color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                    Now Calling
                  </div>
                  <div className="ref">{currentVerse.reference}</div>
                  <div style={{ fontSize: '0.82rem', color: 'var(--muted)', marginTop: '0.3rem' }}>
                    {currentVerse.book} · Chapter {currentVerse.chapter} · Verse {currentVerse.verseNum}
                  </div>
                  {/* Show verse text to host immediately so they can read it aloud */}
                  {currentVerse.text && (
                    <div className="text fade-in" style={{ marginTop: '0.75rem', fontSize: '0.95rem', borderTop: '1px solid rgba(212,175,55,0.2)', paddingTop: '0.75rem' }}>
                      “{currentVerse.text}”
                    </div>
                  )}
                  {!verseRevealed
                    ? <button className="btn btn-navy" onClick={revealVerse} style={{ marginTop: '0.75rem', width: '100%' }}>
                        👁 Broadcast Verse Text to Players
                      </button>
                    : <div style={{ marginTop: '0.5rem', fontSize: '0.8rem', color: 'var(--green2)' }}>✓ Verse text broadcast to all players</div>
                  }
                </div>
              )}
            </>
          )}

          {/* Finished */}
          {status === 'finished' && (
            <div className="card">
              <button className="btn btn-navy btn-full" onClick={resetGame}>🔄 Play Again</button>
            </div>
          )}

          {/* Called verses log — expandable with text */}
          {calledVerses.length > 0 && (
            <div className="card">
              <div className="section-title">Called Verses ({calledVerses.length})</div>
              <div className="called-list">
                {calledVerses.map((v, i) => (
                  <div key={v.id} style={{ width: '100%' }}>
                    <span
                      className={`chip ${i === 0 ? 'latest' : ''}`}
                      style={{ cursor: 'pointer', userSelect: 'none' }}
                      onClick={() => setExpandedVerse(expandedVerse === v.id ? null : v.id)}
                      title="Click to see verse text"
                    >
                      {v.reference} {expandedVerse === v.id ? '▲' : '▼'}
                    </span>
                    {expandedVerse === v.id && v.text && (
                      <div style={{ fontSize: '0.8rem', color: 'var(--cream)', fontStyle: 'italic', padding: '0.4rem 0.6rem', background: 'rgba(212,175,55,0.06)', borderLeft: '2px solid var(--gold)', marginTop: '0.3rem', borderRadius: '0 4px 4px 0', lineHeight: 1.5 }}>
                        “{v.text}”
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ── Win overlay ── */}
      {winner && (
        <div className="overlay">
          <div className="win-card fade-in">
            <div className="confetti">🎉</div>
            <h2>BINGO!</h2>
            <p style={{ fontSize: '1.3rem', fontFamily: 'Cinzel, serif', color: 'var(--gold)', margin: '0.5rem 0 1rem' }}>
              {winner} wins!
            </p>
            <p>Congratulations on knowing God's Word! 🙌</p>
            <button className="btn btn-gold" onClick={resetGame} style={{ marginTop: '1rem' }}>
              🔄 Play Again
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
