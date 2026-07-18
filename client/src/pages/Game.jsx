import { useEffect, useState, useCallback, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { socket } from '../socket';

// ── Bingo Card Component ───────────────────────────────────────────────────
function BingoCard({ card, marked, currentVerse, calledIds, onMarkCell, gameOver }) {
  if (!card || card.length === 0) return null;

  return (
    <div>
      <div className="bingo-header">
        {['B','I','B','L','E'].map((l, i) => <span key={i}>{l}</span>)}
      </div>
      <div className="bingo-grid">
        {card.map((cell, idx) => {
          const isMarked    = marked.includes(idx);
          const isFree      = cell.free;
          const isCalled    = calledIds.has(cell.id);
          const isAvailable = isCalled && !isMarked && !isFree;

          let cls = 'bingo-cell';
          if (isFree)      cls += ' free';
          else if (isMarked) cls += ' marked';
          else if (isCalled) cls += ' called';
          else               cls += ' unavailable';

          return (
            <div
              key={idx}
              className={cls}
              onClick={() => isAvailable && !gameOver && onMarkCell(cell, idx)}
              title={isAvailable ? `Click to mark — ${cell.reference}` : cell.reference}
            >
              {isMarked && !isFree && <span className="check">✓</span>}
              {!isFree && <span className="cell-book">{cell.book}</span>}
              <span className="cell-chv">{isFree ? '✝ FREE' : `${cell.chapter}:${cell.verse}`}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── Main Game Page ──────────────────────────────────────────────────────────
export default function Game() {
  const { roomCode } = useParams();
  const navigate = useNavigate();

  const playerName = sessionStorage.getItem('playerName') || 'Player';
  const playerToken = sessionStorage.getItem('playerToken');

  const [card, setCard] = useState([]);
  const [marked, setMarked] = useState([]);
  const [calledIds, setCalledIds] = useState(new Set());
  const [calledVerses, setCalledVerses] = useState([]);
  const [currentVerse, setCurrentVerse] = useState(null);
  const [revealedText, setRevealedText] = useState('');
  const [gameStarted, setGameStarted] = useState(false);
  const [gameOver, setGameOver] = useState(false);
  const [winner, setWinner] = useState(null);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [bingoAvailable, setBingoAvailable] = useState(false);
  const [lastMarkedVerse, setLastMarkedVerse] = useState(null); // show verse text flash after marking

  const BINGO_LINES = [
    [0,1,2,3,4], [5,6,7,8,9], [10,11,12,13,14], [15,16,17,18,19], [20,21,22,23,24],
    [0,5,10,15,20], [1,6,11,16,21], [2,7,12,17,22], [3,8,13,18,23], [4,9,14,19,24],
    [0,6,12,18,24], [4,8,12,16,20],
  ];

  // Best line progress: max cells marked in any single line
  const bingoProgress = useMemo(() => {
    if (!marked.length) return { best: 0, line: null };
    const s = new Set(marked);
    let best = 0, bestLine = null;
    for (const line of BINGO_LINES) {
      const count = line.filter(i => s.has(i)).length;
      if (count > best) { best = count; bestLine = line; }
    }
    return { best, line: bestLine };
  }, [marked]);

  // Whether the current called verse is on this player's card
  const cardMatchIndex = useMemo(() => {
    if (!currentVerse || !card.length) return -1;
    return card.findIndex(c => c.id === currentVerse.id);
  }, [currentVerse, card]);

  function hasBingo(markedArr) {
    const s = new Set(markedArr);
    return BINGO_LINES.some(line => line.every(i => s.has(i)));
  }

  const showError = useCallback((msg) => {
    setError(msg);
    setTimeout(() => setError(''), 4000);
  }, []);

  const showInfo = useCallback((msg) => {
    setInfo(msg);
    setTimeout(() => setInfo(''), 3500);
  }, []);

  useEffect(() => {
    function syncPlayerSession() {
      if (!playerToken) return;
      socket.emit('reconnect-player', { roomCode, playerToken });
    }

    function onConnect() {
      syncPlayerSession();
    }

    if (!socket.connected) socket.connect();
    else syncPlayerSession();

    socket.on('connect', onConnect);

    socket.on('game-started', ({ card, marked: initialMarked }) => {
      setCard(card);
      setMarked(initialMarked);
      setCalledIds(new Set());
      setCalledVerses([]);
      setCurrentVerse(null);
      setRevealedText('');
      setGameStarted(true);
      setGameOver(false);
      setWinner(null);
      setBingoAvailable(false);
    });

    socket.on('game-state-sync', ({ status, winner, card, marked, currentVerse, calledVerses, revealedText }) => {
      setCard(card || []);
      setMarked(marked || []);
      setCalledVerses(calledVerses || []);
      setCalledIds(new Set((calledVerses || []).map(verse => verse.id)));
      setCurrentVerse(currentVerse || null);
      setRevealedText(revealedText || '');
      setGameStarted(status !== 'waiting');
      setGameOver(status === 'finished');
      setWinner(winner || null);
      setBingoAvailable(hasBingo(marked || []));
    });

    socket.on('verse-called', ({ verse }) => {
      setCurrentVerse(verse);
      setRevealedText('');
      setCalledIds(prev => new Set([...prev, verse.id]));
      setCalledVerses(prev => [verse, ...prev]);
    });

    socket.on('verse-revealed', ({ text }) => {
      setRevealedText(text);
    });

    socket.on('square-marked', ({ cardIndex, marked: newMarked, auto }) => {
      setMarked(newMarked);
      if (hasBingo(newMarked)) setBingoAvailable(true);
      // Show the verse text as a learning flash
      const cell = card[cardIndex];
      if (cell) setLastMarkedVerse({ reference: cell.reference, text: currentVerse?.text || '' });
      setTimeout(() => setLastMarkedVerse(null), 4000);
      showInfo(auto ? '✓ Verse on your card auto-marked!' : '✓ Square marked!');
    });

    socket.on('mark-error', ({ message }) => showError(message));

    socket.on('bingo-invalid', ({ message }) => showError(message));

    socket.on('game-over', ({ winner }) => {
      setGameOver(true);
      setWinner(winner);
    });

    socket.on('game-reset', () => {
      setGameStarted(false);
      setCard([]);
      setMarked([]);
      setCalledIds(new Set());
      setCurrentVerse(null);
      setRevealedText('');
      setGameOver(false);
      setWinner(null);
      setBingoAvailable(false);
    });

    socket.on('room-closed', () => {
      showError('The host has ended the game.');
      setTimeout(() => navigate('/'), 2500);
    });

    return () => {
      socket.off('connect', onConnect);
      socket.off('game-started');
      socket.off('game-state-sync');
      socket.off('verse-called');
      socket.off('verse-revealed');
      socket.off('square-marked');
      socket.off('mark-error');
      socket.off('bingo-invalid');
      socket.off('game-over');
      socket.off('game-reset');
      socket.off('room-closed');
    };
  }, [navigate, playerToken, roomCode, showError, showInfo]);

  function markCell(cell, idx) {
    socket.emit('mark-square', { roomCode, verseId: cell.id, cardIndex: idx });
  }

  function reviewClue() {
    socket.emit('request-clue', { roomCode });
  }

  function claimBingo() {
    socket.emit('claim-bingo', { roomCode });
  }

  return (
    <div className="page" style={{ paddingBottom: '3rem' }}>
      {/* Header */}
      <div style={{ textAlign: 'center', marginBottom: '1rem', width: '100%', maxWidth: 600 }}>
        <div style={{ color: 'var(--gold)', fontSize: '1.4rem', fontFamily: 'Cinzel, serif', fontWeight: 700 }}>
          ✝ Bible Bingo
        </div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.75rem', marginTop: '0.35rem' }}>
          <span className="badge badge-green">PLAYER</span>
          <span style={{ color: 'var(--cream)', fontSize: '0.95rem' }}>{playerName}</span>
          <span style={{ color: 'var(--muted)', fontSize: '0.82rem' }}>· Room {roomCode}</span>
        </div>
      </div>

      {/* Alerts */}
      {error && <div className="alert alert-error fade-in" style={{ maxWidth: 600, width: '100%' }}>{error}</div>}
      {info  && <div className="alert alert-success fade-in" style={{ maxWidth: 600, width: '100%' }}>{info}</div>}

      {/* Last-marked verse flash */}
      {lastMarkedVerse && (
        <div className="alert alert-info fade-in" style={{ maxWidth: 600, width: '100%' }}>
          <strong>{lastMarkedVerse.reference}:</strong> <em style={{ fontSize: '0.88rem' }}>{lastMarkedVerse.text}</em>
        </div>
      )}

      {/* Waiting state */}
      {!gameStarted && (
        <div className="card fade-in" style={{ textAlign: 'center' }}>
          <span className="waiting-pulse" />
          <span style={{ color: 'var(--muted)' }}>Waiting for the host to start the game…</span>
          <p style={{ marginTop: '0.75rem', color: 'var(--muted)', fontSize: '0.82rem' }}>
            🏆 <strong style={{ color: 'var(--gold)' }}>How to win:</strong> Get 5 in a row (row, column or diagonal) → tap <strong>CLAIM BINGO!</strong>
          </p>
          <p style={{ marginTop: '1rem', color: 'var(--muted)', fontSize: '0.85rem' }}>
            Room: <strong style={{ color: 'var(--gold)' }}>{roomCode}</strong>
          </p>
        </div>
      )}

      {/* Game is live */}
      {gameStarted && (
        <div style={{ width: '100%', maxWidth: 600, display: 'flex', flexDirection: 'column', gap: '1rem' }}>

          {/* BINGO progress */}
          <div style={{ background: 'var(--navy2)', border: '1px solid rgba(212,175,55,0.15)', borderRadius: 8, padding: '0.6rem 1rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', color: 'var(--muted)', marginBottom: '0.35rem' }}>
              <span>🏆 Best line: <strong style={{ color: bingoProgress.best >= 4 ? 'var(--gold)' : 'var(--cream)' }}>{bingoProgress.best} / 5</strong></span>
              <span>Marked: {marked.length} / 25</span>
            </div>
            <div className="progress-bar">
              <div className="fill" style={{ width: `${(bingoProgress.best / 5) * 100}%` }} />
            </div>
            {bingoProgress.best >= 4 && !bingoAvailable && (
              <p style={{ fontSize: '0.75rem', color: 'var(--gold)', marginTop: '0.3rem' }}>⚡ One more to BINGO!</p>
            )}
          </div>

          {/* "You have this verse!" banner */}
          {currentVerse && cardMatchIndex !== -1 && !marked.includes(cardMatchIndex) && (
            <div className="alert alert-info fade-in" style={{ fontWeight: 600 }}>
              ✨ <strong>{currentVerse.reference}</strong> is on your card! Find it and tap it to mark ↓
            </div>
          )}
          {currentVerse && cardMatchIndex !== -1 && marked.includes(cardMatchIndex) && (
            <div className="alert alert-success fade-in">
              ✓ You already marked <strong>{currentVerse.reference}</strong>
            </div>
          )}

          {/* Current verse callout */}
          {currentVerse ? (
            <div className="verse-callout fade-in">
              <div style={{ fontSize: '0.72rem', color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                Current Verse
              </div>
              <div className="ref">{currentVerse.reference}</div>
              <div style={{ fontSize: '0.82rem', color: 'var(--muted)', marginTop: '0.2rem' }}>
                {currentVerse.book} · Ch. {currentVerse.chapter} v. {currentVerse.verseNum}
              </div>

              {/* Revealed text */}
              {revealedText && (
                <div className="text fade-in">“{revealedText}”</div>
              )}

              {/* Single Review Clue button */}
              {!revealedText && (
                <div style={{ marginTop: '0.75rem', textAlign: 'center' }}>
                  <button
                    className="btn btn-purple"
                    onClick={reviewClue}
                    style={{ fontSize: '0.88rem', padding: '0.6rem 1.4rem' }}
                  >
                    🔍 Review Clue
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="card" style={{ textAlign: 'center' }}>
              <span className="waiting-pulse" />
              <span style={{ color: 'var(--muted)' }}>Waiting for the host to call a verse…</span>
            </div>
          )}

          {/* BINGO button */}
          {bingoAvailable && !gameOver && (
            <button className="btn btn-gold btn-full fade-in" onClick={claimBingo} style={{ fontSize: '1.2rem', padding: '1rem' }}>
              🎉 CLAIM BINGO!
            </button>
          )}

          {/* Bingo Card */}
          <div className="card" style={{ padding: '1rem' }}>
            <div className="section-title" style={{ marginBottom: '0.75rem' }}>Your Card</div>
            <BingoCard
              card={card}
              marked={marked}
              currentVerse={currentVerse}
              calledIds={calledIds}
              onMarkCell={markCell}
              gameOver={gameOver}
            />
            <p style={{ fontSize: '0.75rem', color: 'var(--muted)', marginTop: '0.75rem', textAlign: 'center' }}>
              🟡 Gold = just called · 🟢 Green = marked · 🟣 Purple = FREE
            </p>
          </div>

          {/* Called verses log */}
          {calledVerses.length > 0 && (
            <div className="card">
              <div className="section-title">Called So Far ({calledVerses.length})</div>
              <div className="called-list">
                {calledVerses.map((v, i) => (
                  <span key={v.id} className={`chip ${i === 0 ? 'latest' : ''}`}>
                    {v.reference}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── Win overlay ── */}
      {gameOver && (
        <div className="overlay">
          <div className="win-card fade-in">
            <div className="confetti">🎉</div>
            <h2>BINGO!</h2>
            {winner === playerName ? (
              <>
                <p style={{ fontSize: '1.3rem', fontFamily: 'Cinzel, serif', color: 'var(--gold)', margin: '0.5rem 0 0.75rem' }}>
                  You won! 🙌
                </p>
                <p>Well done — you know God's Word!</p>
              </>
            ) : (
              <>
                <p style={{ fontSize: '1.1rem', color: 'var(--cream)', margin: '0.5rem 0 0.75rem' }}>
                  <strong style={{ color: 'var(--gold)' }}>{winner}</strong> got BINGO!
                </p>
                <p>Great game — keep studying the Word!</p>
              </>
            )}
            <button className="btn btn-navy" onClick={() => navigate('/')} style={{ marginTop: '1.5rem' }}>
              ← Back to Home
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
