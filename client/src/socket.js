import { io } from 'socket.io-client';

// When players join via QR (e.g. http://192.168.1.x:5173), this ensures
// the socket connects back to the same machine's server port, not their own localhost.
const SERVER_URL = import.meta.env.VITE_SERVER_URL
  || (import.meta.env.DEV
    ? `http://${window.location.hostname}:3001`
    : window.location.origin);

export const socket = io(SERVER_URL, {
  autoConnect: false,
  reconnection: true,
  reconnectionAttempts: 5,
  reconnectionDelay: 1000,
});
