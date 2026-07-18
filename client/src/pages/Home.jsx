import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { socket } from '../socket';

export default function Home() {
  const navigate = useNavigate();
  const [hostName, setHostName] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  function handleCreateRoom() {
    if (!hostName.trim()) return setError('Please enter your name.');
    setError('');
    setLoading(true);

    if (!socket.connected) socket.connect();

    socket.once('room-created', ({ roomCode, qrDataUrl, joinUrl }) => {
      setLoading(false);
      sessionStorage.setItem('hostName', hostName.trim());
      sessionStorage.setItem('roomCode', roomCode);
      sessionStorage.setItem('qrDataUrl', qrDataUrl);
      sessionStorage.setItem('joinUrl', joinUrl);
      navigate(`/host/${roomCode}`);
    });

    socket.emit('create-room', { hostName: hostName.trim() });
  }

  function handleJoinRoom() {
    const code = joinCode.trim().toUpperCase();
    if (!code) return setError('Please enter a room code.');
    navigate(`/join/${code}`);
  }

  return (
    <div className="page" style={{ justifyContent: 'center' }}>
      <div className="logo fade-in">
        <div className="cross">✝</div>
        <h1>Bible Bingo</h1>
        <p className="subtitle">Test your knowledge of God's Word</p>
      </div>

      {error && <div className="alert alert-error" style={{ maxWidth: 480, width: '100%' }}>{error}</div>}

      {/* ── Create Room ── */}
      <div className="card fade-in" style={{ marginBottom: '1.5rem' }}>
        <h2 style={{ color: 'var(--gold)', marginBottom: '1.25rem', fontSize: '1.2rem' }}>
          🎯 Host a Game
        </h2>
        <div className="input-group">
          <label>Your Name</label>
          <input
            type="text"
            placeholder="e.g. Pastor John"
            value={hostName}
            onChange={e => setHostName(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && handleCreateRoom()}
            maxLength={30}
          />
        </div>
        <button
          className="btn btn-gold btn-full"
          onClick={handleCreateRoom}
          disabled={loading}
        >
          {loading ? 'Creating room…' : '✦ Create Room'}
        </button>
      </div>

      {/* ── Join Room ── */}
      <div className="card fade-in">
        <h2 style={{ color: 'var(--cream)', marginBottom: '1.25rem', fontSize: '1.2rem' }}>
          🔗 Join a Game
        </h2>
        <div className="input-group">
          <label>Room Code</label>
          <input
            type="text"
            placeholder="e.g. AB3X7Z"
            value={joinCode}
            onChange={e => setJoinCode(e.target.value.toUpperCase())}
            onKeyDown={e => e.key === 'Enter' && handleJoinRoom()}
            maxLength={8}
          />
        </div>
        <button className="btn btn-navy btn-full" onClick={handleJoinRoom}>
          → Enter Room
        </button>
        <p style={{ textAlign: 'center', color: 'var(--muted)', fontSize: '0.82rem', marginTop: '1rem' }}>
          Or scan the QR code shown by your host
        </p>
      </div>
    </div>
  );
}
