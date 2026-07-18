const rooms = new Map();

function generateCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

export function createRoom(hostSocketId, hostName) {
  let code;
  do { code = generateCode(); } while (rooms.has(code));

  const room = {
    code,
    host: { socketId: hostSocketId, name: hostName },
    players: [],
    status: 'waiting',     // 'waiting' | 'playing' | 'finished'
    versePool: [],
    calledVerses: [],
    currentVerse: null,
    currentRevealText: '',
    winner: null,
  };
  rooms.set(code, room);
  return room;
}

export function getRoom(code) {
  return rooms.get(code) || null;
}

export function addPlayer(code, socketId, name, token) {
  const room = rooms.get(code);
  if (!room) return null;
  const existing = room.players.find(p => p.socketId === socketId);
  if (existing) return existing;
  const existingByToken = token ? room.players.find(p => p.token === token) : null;
  if (existingByToken) {
    existingByToken.socketId = socketId;
    existingByToken.name = name;
    existingByToken.connected = true;
    return existingByToken;
  }
  const player = { socketId, name, token, card: [], marked: [], connected: true };
  room.players.push(player);
  return player;
}

export function removeSocket(socketId) {
  for (const [code, room] of rooms) {
    if (room.host.socketId === socketId) {
      rooms.delete(code);
      return { wasHost: true, code, room };
    }
    const idx = room.players.findIndex(p => p.socketId === socketId);
    if (idx !== -1) {
      room.players.splice(idx, 1);
      return { wasHost: false, code, room };
    }
  }
  return null;
}

export function getRoomBySocket(socketId) {
  for (const room of rooms.values()) {
    if (room.host.socketId === socketId) return room;
    if (room.players.find(p => p.socketId === socketId)) return room;
  }
  return null;
}
