import { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { socket } from '../socket';

export default function Join() {
  const { roomCode: codeFromUrl } = useParams();
  const navigate = useNavigate();

  const [playerName, setPlayerName] = useState('');
  const [roomCode, setRoomCode] = useState(codeFromUrl || '');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  function generatePlayerToken() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }

    // Fallback for contexts where randomUUID is unavailable (e.g. some LAN HTTP sessions).
    return `p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  }

  function getPlayerToken() {
    const existing = sessionStorage.getItem('playerToken');
    if (existing) return existing;
    const nextToken = generatePlayerToken();
    sessionStorage.setItem('playerToken', nextToken);
    return nextToken;
  }

  useEffect(() => {
    if (codeFromUrl) setRoomCode(codeFromUrl.toUpperCase());
  }, [codeFromUrl]);

  function handleJoin() {
    const name = playerName.trim();
    const code = roomCode.trim().toUpperCase();

    if (!name) return setError('Please enter your name.');
    if (!code) return setError('Please enter a room code.');
    if (code.length < 4) return setError('Room code looks too short — check again.');

    setError('');
    setLoading(true);

    if (!socket.connected) socket.connect();

    function onJoined({ roomCode: confirmedCode, playerName: confirmedName }) {
      setLoading(false);
      sessionStorage.setItem('playerName', confirmedName);
      sessionStorage.setItem('roomCode', confirmedCode);
      navigate(`/game/${confirmedCode}`);
    }

    function onError({ message }) {
      setLoading(false);
      setError(message);
      socket.off('room-joined', onJoined);
      socket.off('room-error', onError);
    }

    socket.once('room-joined', onJoined);
    socket.once('room-error', onError);

    socket.emit('join-room', { roomCode: code, playerName: name, playerToken: getPlayerToken() });
  }

  return (
    <div className="page" style={{ justifyContent: 'center' }}>
      <div className="logo fade-in" style={{ marginBottom: '2rem' }}>
        <div className="cross" style={{ fontSize: '1.6rem' }}>✝</div>
        <h1 style={{ fontSize: '2rem' }}>Bible Bingo</h1>
        <p className="subtitle">Join the game</p>
      </div>

      <div className="card fade-in">
        <h2 style={{ color: 'var(--cream)', marginBottom: '1.25rem', fontSize: '1.15rem' }}>
          Enter Your Details
        </h2>

        {error && <div className="alert alert-error">{error}</div>}

        <div className="input-group">
          <label>Your Name</label>
          <input
            type="text"
            placeholder="e.g. Mary"
            value={playerName}
            onChange={e => setPlayerName(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && handleJoin()}
            maxLength={30}
            autoFocus
          />
        </div>

        <div className="input-group">
          <label>Room Code</label>
          <input
            type="text"
            placeholder="e.g. AB3X7Z"
            value={roomCode}
            onChange={e => setRoomCode(e.target.value.toUpperCase())}
            onKeyDown={e => e.key === 'Enter' && handleJoin()}
            maxLength={8}
          />
        </div>

        <button
          className="btn btn-gold btn-full"
          onClick={handleJoin}
          disabled={loading}
          style={{ marginTop: '0.5rem' }}
        >
          {loading ? 'Joining…' : '→ Join Game'}
        </button>

        <button
          className="btn btn-navy btn-full"
          onClick={() => navigate('/')}
          style={{ marginTop: '0.5rem' }}
        >
          ← Back
        </button>
      </div>
    </div>
  );
}
