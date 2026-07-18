import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import QRCode from 'qrcode';
import os from 'os';
import { existsSync, readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { createRoom, getRoom, addPlayer, removeSocket, getRoomBySocket } from './rooms.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ALL_VERSES = JSON.parse(readFileSync(join(__dirname, 'data/verses.json'), 'utf-8'));

const app = express();
app.use(cors());
app.use(express.json());

const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: { origin: '*', methods: ['GET', 'POST'] }
});

const PORT = process.env.PORT || 3001;
const HOST_RECONNECT_GRACE_MS = 30000;
const hostRemovalTimers = new Map();

// ── Utilities ────────────────────────────────────────────────────────────────

function getLocalIP() {
  const interfaces = os.networkInterfaces();
  for (const iface of Object.values(interfaces)) {
    for (const alias of iface) {
      if (alias.family === 'IPv4' && !alias.internal) return alias.address;
    }
  }
  return 'localhost';
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function getJoinBaseUrl(socket) {
  if (process.env.PUBLIC_BASE_URL) {
    return process.env.PUBLIC_BASE_URL.replace(/\/$/, '');
  }

  const headers = socket.handshake?.headers || {};

  if (headers.origin) {
    try {
      const originUrl = new URL(String(headers.origin));
      if (['localhost', '127.0.0.1', '::1'].includes(originUrl.hostname)) {
        originUrl.hostname = getLocalIP();
      }
      return originUrl.origin.replace(/\/$/, '');
    } catch {
      return String(headers.origin).replace(/\/$/, '');
    }
  }

  const forwardedProto = headers['x-forwarded-proto'] ? String(headers['x-forwarded-proto']).split(',')[0].trim() : null;
  const forwardedHost = headers['x-forwarded-host'] ? String(headers['x-forwarded-host']).split(',')[0].trim() : null;
  const host = forwardedHost || headers.host;

  if (host) {
    const proto = forwardedProto || 'http';
    const parts = String(host).split(':');
    const hostname = parts[0];
    const port = parts[1] ? `:${parts[1]}` : '';
    const normalizedHost = ['localhost', '127.0.0.1', '::1'].includes(hostname) ? `${getLocalIP()}${port}` : String(host);
    return `${proto}://${normalizedHost}`.replace(/\/$/, '');
  }

  return `http://${getLocalIP()}:${PORT}`;
}

/**
 * Build a 5×5 bingo card.
 * Index 12 (centre) is always FREE.
 * The remaining 24 cells are drawn randomly from the verse pool.
 */
function generateCard(pool) {
  const selected = shuffle(pool).slice(0, 24);
  const card = [];
  let si = 0;
  for (let i = 0; i < 25; i++) {
    if (i === 12) {
      card.push({ id: 'FREE', reference: 'FREE', text: 'Free Space', free: true });
    } else {
      card.push({ ...selected[si++], free: false });
    }
  }
  return card;
}

/** Returns true if any row, column, or diagonal is fully in markedSet. */
function checkBingo(markedSet) {
  const LINES = [
    [0,1,2,3,4], [5,6,7,8,9], [10,11,12,13,14], [15,16,17,18,19], [20,21,22,23,24],
    [0,5,10,15,20], [1,6,11,16,21], [2,7,12,17,22], [3,8,13,18,23], [4,9,14,19,24],
    [0,6,12,18,24], [4,8,12,16,20],
  ];
  return LINES.some(line => line.every(idx => markedSet.has(idx)));
}

function hasFullCard(markedSet) {
  return markedSet.size === 25;
}

function endGame(roomCode, room, winnerName, card, marked) {
  room.status = 'finished';
  room.winner = winnerName;
  io.to(roomCode).emit('game-over', {
    winner: winnerName,
    card,
    marked,
  });
}

function autoMarkCalledVerse(roomCode, room, verse) {
  if (!room || room.status !== 'playing') return;

  for (const player of room.players) {
    if (!player.connected || !player.socketId) continue;

    const cardIndex = player.card.findIndex(cell => cell.id === verse.id);
    if (cardIndex === -1 || player.marked.has(cardIndex)) continue;

    player.marked.add(cardIndex);
    io.to(player.socketId).emit('square-marked', {
      cardIndex,
      marked: [...player.marked],
      auto: true,
    });

    if (hasFullCard(player.marked)) {
      endGame(roomCode, room, player.name, player.card, [...player.marked]);
      console.log(`FULL CARD! Winner: ${player.name} in room ${roomCode}`);
      return;
    }
  }
}

function serializeVerse(verse) {
  if (!verse) return null;
  return {
    id: verse.id,
    reference: verse.reference,
    book: verse.book,
    chapter: verse.chapter,
    verseNum: verse.verseNum ?? verse.verse,
    text: verse.text,
  };
}

// ── Socket events ─────────────────────────────────────────────────────────────

io.on('connection', (socket) => {
  console.log(`+ connected ${socket.id}`);

  // ── Host reconnects after page refresh / HMR ────────────────────────────
  socket.on('reconnect-host', ({ roomCode }) => {
    const room = getRoom(roomCode);
    if (!room) return socket.emit('room-error', { message: 'Room no longer exists. Please create a new room.' });

    const pendingRemoval = hostRemovalTimers.get(roomCode);
    if (pendingRemoval) {
      clearTimeout(pendingRemoval);
      hostRemovalTimers.delete(roomCode);
    }

    // Update the stored host socket ID so commands work again
    room.host.socketId = socket.id;
    socket.join(roomCode);
    socket.emit('host-reconnected', {
      roomCode,
      players: room.players.map(p => p.name),
      status: room.status,
    });
    console.log(`Host reconnected to ${roomCode} as ${socket.id}`);
  });

  // ── Host creates a room ──────────────────────────────────────────────────
  socket.on('create-room', async ({ hostName }) => {
    if (!hostName?.trim()) return;
    const room = createRoom(socket.id, hostName.trim());
    socket.join(room.code);

    const joinBaseUrl = getJoinBaseUrl(socket);
    const joinUrl = `${joinBaseUrl}/join/${room.code}`;
    const qrDataUrl = await QRCode.toDataURL(joinUrl, { width: 300, margin: 2 });

    socket.emit('room-created', { roomCode: room.code, qrDataUrl, joinUrl });
    console.log(`Room created: ${room.code} by ${hostName}`);
  });

  // ── Player joins a room ──────────────────────────────────────────────────
  socket.on('join-room', ({ roomCode, playerName, playerToken }) => {
    const code = roomCode?.toUpperCase().trim();
    if (!code || !playerName?.trim()) return;

    const room = getRoom(code);
    if (!room) return socket.emit('room-error', { message: 'Room not found. Check the code and try again.' });
    if (room.status !== 'waiting') return socket.emit('room-error', { message: 'This game has already started.' });

    const player = addPlayer(code, socket.id, playerName.trim(), playerToken);
    if (!player) return socket.emit('room-error', { message: 'Could not join room.' });

    socket.join(code);
    socket.emit('room-joined', {
      roomCode: code,
      playerName: player.name,
      players: room.players.map(p => p.name),
    });
    io.to(code).emit('players-updated', { players: room.players.map(p => p.name) });
    console.log(`${playerName} joined ${code}`);
  });

  socket.on('reconnect-player', ({ roomCode, playerToken }) => {
    const code = roomCode?.toUpperCase().trim();
    if (!code || !playerToken) return;

    const room = getRoom(code);
    if (!room) return;

    const player = room.players.find(p => p.token === playerToken);
    if (!player) return;

    player.socketId = socket.id;
    player.connected = true;
    socket.join(code);

    socket.emit('game-state-sync', {
      status: room.status,
      winner: room.winner,
      card: player.card,
      marked: [...player.marked],
      currentVerse: serializeVerse(room.currentVerse),
      calledVerses: [...room.calledVerses].reverse().map(serializeVerse),
      revealedText: room.currentRevealText,
    });

    io.to(code).emit('players-updated', {
      players: room.players.filter(p => p.connected).map(p => p.name),
    });
  });

  // ── Host starts the game ─────────────────────────────────────────────────
  socket.on('start-game', ({ roomCode }) => {
    const room = getRoom(roomCode);
    if (!room || room.host.socketId !== socket.id) return;
    // Allow host to start solo (useful for testing or self-play)

    room.status = 'playing';
    room.versePool = shuffle(ALL_VERSES);
    room.calledVerses = [];
    room.currentVerse = null;
    room.currentRevealText = '';
    room.winner = null;

    // Assign individual cards
    room.players.forEach(player => {
      player.connected = true;
      player.card = generateCard(ALL_VERSES);
      player.marked = new Set([12]); // centre FREE pre-marked
      io.to(player.socketId).emit('game-started', {
        card: player.card,
        marked: [12],
      });
    });

    socket.emit('game-started-host', { playerCount: room.players.length });
    console.log(`Game started in room ${roomCode}`);
  });

  // ── Host calls a specific verse (drill-down selection) ──────────────────
  socket.on('call-specific-verse', ({ roomCode, verseId }) => {
    const room = getRoom(roomCode);
    if (!room || room.host.socketId !== socket.id || room.status !== 'playing') return;

    const verse = ALL_VERSES.find(v => v.id === verseId);
    if (!verse) return socket.emit('room-error', { message: 'Verse not found.' });
    if (room.calledVerses.find(v => v.id === verseId)) {
      return socket.emit('room-error', { message: `${verse.reference} has already been called!` });
    }

    room.calledVerses.push(verse);
    room.currentVerse = verse;
    room.currentRevealText = '';
    io.to(roomCode).emit('verse-called', {
      verse: serializeVerse(verse),
      calledCount: room.calledVerses.length,
      totalCount: ALL_VERSES.length,
    });
    autoMarkCalledVerse(roomCode, room, verse);
    console.log(`Called: ${verse.reference} in room ${roomCode}`);
  });

  // ── Host calls next verse (random fallback) ──────────────────────────────
  socket.on('call-verse', ({ roomCode }) => {
    const room = getRoom(roomCode);
    if (!room || room.host.socketId !== socket.id || room.status !== 'playing') return;

    const calledIds = new Set(room.calledVerses.map(v => v.id));
    const remaining = room.versePool.filter(v => !calledIds.has(v.id));
    if (remaining.length === 0) {
      return socket.emit('room-error', { message: 'All verses have been called! No more verses in the pool.' });
    }

    const verse = remaining[Math.floor(Math.random() * remaining.length)];
    room.calledVerses.push(verse);
    room.currentVerse = verse;
    room.currentRevealText = '';

    // Broadcast only the reference — players must recall (or use clues)
    io.to(roomCode).emit('verse-called', {
      verse: serializeVerse(verse),
      calledCount: room.calledVerses.length,
      totalCount: room.versePool.length,
    });
    autoMarkCalledVerse(roomCode, room, verse);
    console.log(`Called: ${verse.reference} in room ${roomCode}`);
  });

  // ── Player requests clue — reveals full verse text to that player ─────────
  socket.on('request-clue', ({ roomCode }) => {
    const room = getRoom(roomCode);
    if (!room || !room.currentVerse) return;
    socket.emit('verse-revealed', { text: room.currentVerse.text, reference: room.currentVerse.reference });
  });

  // ── Host reveals full verse text ─────────────────────────────────────────
  socket.on('reveal-verse', ({ roomCode }) => {
    const room = getRoom(roomCode);
    if (!room || room.host.socketId !== socket.id || !room.currentVerse) return;
    room.currentRevealText = room.currentVerse.text;
    io.to(roomCode).emit('verse-revealed', {
      text: room.currentVerse.text,
      reference: room.currentVerse.reference,
    });
  });

  // ── Player marks a square ────────────────────────────────────────────────
  socket.on('mark-square', ({ roomCode, verseId, cardIndex }) => {
    const room = getRoom(roomCode);
    if (!room) return;
    const player = room.players.find(p => p.socketId === socket.id);
    if (!player) return;

    // Validate: the verse must have been called
    const called = room.calledVerses.find(v => v.id === verseId);
    if (!called) return socket.emit('mark-error', { message: 'That verse has not been called yet.' });

    // Validate: card cell matches
    const cell = player.card[cardIndex];
    if (!cell || cell.id !== verseId) return socket.emit('mark-error', { message: 'Invalid square.' });

    player.marked.add(cardIndex);
    socket.emit('square-marked', { cardIndex, marked: [...player.marked], auto: false });

    if (hasFullCard(player.marked)) {
      endGame(roomCode, room, player.name, player.card, [...player.marked]);
      console.log(`FULL CARD! Winner: ${player.name} in room ${roomCode}`);
    }
  });

  // ── Player claims BINGO ──────────────────────────────────────────────────
  socket.on('claim-bingo', ({ roomCode }) => {
    const room = getRoom(roomCode);
    if (!room || room.status !== 'playing') return;
    const player = room.players.find(p => p.socketId === socket.id);
    if (!player) return;

    if (checkBingo(player.marked)) {
      endGame(roomCode, room, player.name, player.card, [...player.marked]);
      console.log(`BINGO! Winner: ${player.name} in room ${roomCode}`);
    } else {
      socket.emit('bingo-invalid', { message: 'Not a valid BINGO yet — keep playing!' });
    }
  });

  // ── Host resets for a new round ──────────────────────────────────────────
  socket.on('reset-game', ({ roomCode }) => {
    const room = getRoom(roomCode);
    if (!room || room.host.socketId !== socket.id) return;
    room.status = 'waiting';
    room.versePool = [];
    room.calledVerses = [];
    room.currentVerse = null;
    room.currentRevealText = '';
    room.winner = null;
    room.players.forEach(p => { p.card = []; p.marked = new Set(); });
    io.to(roomCode).emit('game-reset');
  });

  // ── Disconnect ───────────────────────────────────────────────────────────
  socket.on('disconnect', () => {
    console.log(`- disconnected ${socket.id}`);
    const room = getRoomBySocket(socket.id);
    if (!room) return;

    if (room.host.socketId === socket.id) {
      const existingTimer = hostRemovalTimers.get(room.code);
      if (existingTimer) clearTimeout(existingTimer);

      const hostSocketIdAtDisconnect = socket.id;
      const timer = setTimeout(() => {
        const latestRoom = getRoom(room.code);
        if (!latestRoom) {
          hostRemovalTimers.delete(room.code);
          return;
        }

        // Host has reconnected on a different socket; keep room alive.
        if (latestRoom.host.socketId !== hostSocketIdAtDisconnect) {
          hostRemovalTimers.delete(room.code);
          return;
        }

        const result = removeSocket(hostSocketIdAtDisconnect);
        hostRemovalTimers.delete(room.code);
        if (!result) return;
        io.to(result.code).emit('room-closed', { message: 'The host has left. The game has ended.' });
      }, HOST_RECONNECT_GRACE_MS);

      hostRemovalTimers.set(room.code, timer);
      return;
    }

    const player = room.players.find(p => p.socketId === socket.id);
    if (!player) return;

    if (room.status === 'playing' || room.status === 'finished') {
      player.socketId = null;
      player.connected = false;
    } else {
      room.players = room.players.filter(p => p !== player);
    }

    io.to(room.code).emit('players-updated', {
      players: room.players.filter(p => p.connected).map(p => p.name),
    });
  });
});

// ── Health check ─────────────────────────────────────────────────────────────
app.get('/health', (_req, res) => res.json({ status: 'ok', verses: ALL_VERSES.length }));

// ── Verse index (id + reference only — no text) for host drill-down ──────────
app.get('/api/verses-index', (_req, res) => {
  res.json(ALL_VERSES.map(({ id, reference, book, chapter, verse }) => ({ id, reference, book, chapter, verse })));
});

const clientDistPath = join(__dirname, '..', 'client', 'dist');
if (existsSync(clientDistPath)) {
  app.use(express.static(clientDistPath));

  app.get(/^(?!\/api|\/health|\/socket\.io).*/, (_req, res) => {
    res.sendFile(join(clientDistPath, 'index.html'));
  });
}

httpServer.listen(PORT, () => {
  console.log(`\nBible Bingo server running on http://localhost:${PORT}`);
  console.log(`Local network: http://${getLocalIP()}:${PORT}`);
  console.log(`Loaded ${ALL_VERSES.length} verses\n`);
});
