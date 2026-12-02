import { io, Socket } from 'socket.io-client';

let socketInstance: Socket | null = null;

export function getSocket(): Socket {
  if (!socketInstance) {
    const serverUrl = (import.meta.env.VITE_SOCKET_URL as string | undefined)?.trim() || undefined;
    socketInstance = io(serverUrl, {
      autoConnect: true,
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 600,
      reconnectionDelayMax: 4000,
      transports: ['websocket', 'polling'],
    });
  }
  return socketInstance;
}
