import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { Server as SocketIOServer } from 'socket.io';
import { createServer as createViteServer } from 'vite';

import {
  HEAD_STRING_X,
  TABLE_HEIGHT,
  TURN_DURATION_SEC,
} from './src/shared/types.ts';
import type {
  AimState,
  ChatEmotePayload,
  GameStateSnapshot,
  PlayerInfo,
  PlayerSeat,
  ShotParams,
  TableTheme,
} from './src/shared/types.ts';
import {
  FIXED_DT,
  applyShotImpulse,
  clamp,
  cloneBalls,
  createInitialBalls,
  findValidCueBallPosition,
  isValidCueBallPosition,
  stepPhysics,
} from './src/shared/physics.ts';
import { evaluateShot } from './src/shared/rules.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const ALLOWED_EMOTES = new Set([
  'Good luck!',
  'Nice shot!',
  'Oops!',
  'Unlucky!',
  'Well played!',
  'Close one!',
  'Rematch?',
]);

const AVATAR_COLORS = ['#F59E0B', '#38BDF8', '#10B981', '#F43F5E', '#A78BFA', '#FB923C'];

interface ServerRoom {
  roomId: string;
  state: GameStateSnapshot;
  sockets: [string | null, string | null];
  turnTimer: ReturnType<typeof setTimeout> | null;
  shotTimer: ReturnType<typeof setTimeout> | null;
  createdAt: number;
}

interface QueueEntry {
  socketId: string;
  name: string;
  theme: TableTheme;
  joinedAt: number;
}

const rooms = new Map<string, ServerRoom>();
const socketToRoom = new Map<string, { roomId: string; seat: PlayerSeat }>();
const matchmakingQueue: QueueEntry[] = [];

function sanitizeName(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim().slice(0, 18);
  return trimmed.length > 0 ? trimmed : fallback;
}

function sanitizeTheme(raw: unknown): TableTheme {
  if (raw === 'blue' || raw === 'green' || raw === 'burgundy') return raw;
  return 'blue';
}

function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  if (rooms.has(code)) return generateRoomCode();
  return code;
}

function pickAvatarColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

function createInitialRoomState(
  roomId: string,
  p0: PlayerInfo,
  p1: PlayerInfo,
  theme: TableTheme,
  breakerSeat: PlayerSeat = 0
): GameStateSnapshot {
  const seed = Math.floor(Math.random() * 1_000_000) + 1;
  return {
    roomId,
    mode: 'online',
    theme,
    phase: p1.connected ? 'aiming' : 'aiming',
    balls: createInitialBalls(seed),
    players: [p0, p1],
    currentTurn: breakerSeat,
    isBreak: true,
    kitchenOnly: true,
    calledPocket: null,
    winnerSeat: null,
    winReason: null,
    lastBanner: p1.connected
      ? `${breakerSeat === 0 ? p0.name : p1.name} to break`
      : `Waiting for opponent · Code: ${roomId}`,
    turnDeadlineMs: p1.connected ? Date.now() + TURN_DURATION_SEC * 1000 : null,
    turnDurationSec: TURN_DURATION_SEC,
    shotCount: 0,
    rematchVotes: [],
  };
}

function clearRoomTimers(room: ServerRoom): void {
  if (room.turnTimer) {
    clearTimeout(room.turnTimer);
    room.turnTimer = null;
  }
  if (room.shotTimer) {
    clearTimeout(room.shotTimer);
    room.shotTimer = null;
  }
}

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  const io = new SocketIOServer(httpServer, {
    cors: { origin: '*' },
    transports: ['websocket', 'polling'],
  });

  app.use(express.json());

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      onlinePlayers: io.engine.clientsCount,
      activeRooms: rooms.size,
      queueLength: matchmakingQueue.length,
    });
  });

  function broadcastLobbyStats(): void {
    io.emit('lobby:stats', {
      onlineCount: io.engine.clientsCount,
      queueCount: matchmakingQueue.length,
      activeRooms: rooms.size,
    });
  }

  function scheduleTurnTimer(room: ServerRoom): void {
    if (room.turnTimer) {
      clearTimeout(room.turnTimer);
      room.turnTimer = null;
    }

    const st = room.state;
    if (
      st.phase === 'game_over' ||
      st.phase === 'shooting' ||
      !st.players[0].connected ||
      !st.players[1].connected
    ) {
      st.turnDeadlineMs = null;
      return;
    }

    st.turnDeadlineMs = Date.now() + st.turnDurationSec * 1000;
    room.turnTimer = setTimeout(() => {
      if (!rooms.has(room.roomId)) return;
      if (room.state.phase === 'game_over' || room.state.phase === 'shooting') return;

      const timedOutSeat = room.state.currentTurn;
      const nextSeat: PlayerSeat = timedOutSeat === 0 ? 1 : 0;
      room.state.currentTurn = nextSeat;
      room.state.phase = 'ball_in_hand';
      room.state.kitchenOnly = false;
      room.state.calledPocket = null;
      room.state.lastBanner = `Shot clock expired · ${room.state.players[nextSeat].name} gets Ball in Hand`;
      scheduleTurnTimer(room);
      io.to(room.roomId).emit('room:state', room.state);
    }, st.turnDurationSec * 1000);
  }

  function removeFromQueue(socketId: string): void {
    const idx = matchmakingQueue.findIndex((q) => q.socketId === socketId);
    if (idx >= 0) {
      matchmakingQueue.splice(idx, 1);
    }
  }

  function leaveCurrentRoom(socketId: string): void {
    const membership = socketToRoom.get(socketId);
    if (!membership) return;
    socketToRoom.delete(socketId);

    const room = rooms.get(membership.roomId);
    if (!room) return;

    const seat = membership.seat;
    room.sockets[seat] = null;
    room.state.players[seat].connected = false;

    const otherSeat: PlayerSeat = seat === 0 ? 1 : 0;
    const otherSocketId = room.sockets[otherSeat];

    if (!otherSocketId) {
      clearRoomTimers(room);
      rooms.delete(room.roomId);
      broadcastLobbyStats();
      return;
    }

    // If match was active (both had joined), award victory to remaining player
    if (room.state.phase !== 'game_over' && room.state.players[otherSeat].connected) {
      const bothHadJoined = room.state.players[1].id !== '';
      if (bothHadJoined) {
        clearRoomTimers(room);
        room.state.phase = 'game_over';
        room.state.winnerSeat = otherSeat;
        room.state.winReason = `${room.state.players[seat].name} left the match`;
        room.state.lastBanner = `${room.state.players[otherSeat].name} wins by forfeit`;
        room.state.turnDeadlineMs = null;
      }
    }

    io.to(room.roomId).emit('room:state', room.state);
    broadcastLobbyStats();
  }

  io.on('connection', (socket) => {
    broadcastLobbyStats();

    socket.on('queue:join', (payload: { name?: string; theme?: TableTheme }) => {
      leaveCurrentRoom(socket.id);
      removeFromQueue(socket.id);

      const name = sanitizeName(payload?.name, 'Player');
      const theme = sanitizeTheme(payload?.theme);

      // Pair immediately if someone else is waiting
      while (matchmakingQueue.length > 0) {
        const waiting = matchmakingQueue.shift()!;
        const peerSocket = io.sockets.sockets.get(waiting.socketId);
        if (!peerSocket || !peerSocket.connected || waiting.socketId === socket.id) {
          continue;
        }

        const roomId = generateRoomCode();
        const p0: PlayerInfo = {
          seat: 0,
          id: waiting.socketId,
          name: waiting.name,
          avatarColor: pickAvatarColor(waiting.name + waiting.socketId),
          group: null,
          isBot: false,
          connected: true,
        };
        const p1: PlayerInfo = {
          seat: 1,
          id: socket.id,
          name,
          avatarColor: pickAvatarColor(name + socket.id),
          group: null,
          isBot: false,
          connected: true,
        };

        const breaker: PlayerSeat = Math.random() < 0.5 ? 0 : 1;
        const state = createInitialRoomState(roomId, p0, p1, waiting.theme, breaker);
        const room: ServerRoom = {
          roomId,
          state,
          sockets: [waiting.socketId, socket.id],
          turnTimer: null,
          shotTimer: null,
          createdAt: Date.now(),
        };

        rooms.set(roomId, room);
        socketToRoom.set(waiting.socketId, { roomId, seat: 0 });
        socketToRoom.set(socket.id, { roomId, seat: 1 });

        peerSocket.join(roomId);
        socket.join(roomId);

        scheduleTurnTimer(room);

        peerSocket.emit('room:matched', { roomId, seat: 0 as PlayerSeat, state: room.state });
        socket.emit('room:matched', { roomId, seat: 1 as PlayerSeat, state: room.state });
        broadcastLobbyStats();
        return;
      }

      matchmakingQueue.push({
        socketId: socket.id,
        name,
        theme,
        joinedAt: Date.now(),
      });
      socket.emit('queue:status', { status: 'searching', queueCount: matchmakingQueue.length });
      broadcastLobbyStats();
    });

    socket.on('queue:leave', () => {
      removeFromQueue(socket.id);
      socket.emit('queue:status', { status: 'idle', queueCount: matchmakingQueue.length });
      broadcastLobbyStats();
    });

    socket.on('room:create', (payload: { name?: string; theme?: TableTheme }) => {
      leaveCurrentRoom(socket.id);
      removeFromQueue(socket.id);

      const roomId = generateRoomCode();
      const name = sanitizeName(payload?.name, 'Player 1');
      const theme = sanitizeTheme(payload?.theme);

      const p0: PlayerInfo = {
        seat: 0,
        id: socket.id,
        name,
        avatarColor: pickAvatarColor(name + socket.id),
        group: null,
        isBot: false,
        connected: true,
      };
      const p1: PlayerInfo = {
        seat: 1,
        id: '',
        name: 'Waiting for opponent...',
        avatarColor: '#475569',
        group: null,
        isBot: false,
        connected: false,
      };

      const state = createInitialRoomState(roomId, p0, p1, theme, 0);
      const room: ServerRoom = {
        roomId,
        state,
        sockets: [socket.id, null],
        turnTimer: null,
        shotTimer: null,
        createdAt: Date.now(),
      };

      rooms.set(roomId, room);
      socketToRoom.set(socket.id, { roomId, seat: 0 });
      socket.join(roomId);

      socket.emit('room:created', { roomId, seat: 0 as PlayerSeat, state: room.state });
      broadcastLobbyStats();
    });

    socket.on('room:join', (payload: { roomId?: string; name?: string }) => {
      const code = typeof payload?.roomId === 'string' ? payload.roomId.trim().toUpperCase() : '';
      const room = rooms.get(code);
      if (!room) {
        socket.emit('room:error', { message: `Room "${code}" not found. Check the code and try again.` });
        return;
      }

      if (room.sockets[1] !== null && room.sockets[1] !== socket.id) {
        socket.emit('room:error', { message: `Room "${code}" is already full.` });
        return;
      }

      leaveCurrentRoom(socket.id);
      removeFromQueue(socket.id);

      const name = sanitizeName(payload?.name, 'Player 2');
      room.sockets[1] = socket.id;
      room.state.players[1] = {
        seat: 1,
        id: socket.id,
        name,
        avatarColor: pickAvatarColor(name + socket.id),
        group: null,
        isBot: false,
        connected: true,
      };

      room.state.lastBanner = `${room.state.players[room.state.currentTurn].name} to break`;
      socketToRoom.set(socket.id, { roomId: code, seat: 1 });
      socket.join(code);

      scheduleTurnTimer(room);

      socket.emit('room:joined', { roomId: code, seat: 1 as PlayerSeat, state: room.state });
      io.to(code).emit('room:state', room.state);
      broadcastLobbyStats();
    });

    socket.on('room:leave', () => {
      const membership = socketToRoom.get(socket.id);
      if (membership) {
        socket.leave(membership.roomId);
      }
      leaveCurrentRoom(socket.id);
    });

    socket.on('aim:update', (payload: { roomId?: string; aim?: AimState }) => {
      const membership = socketToRoom.get(socket.id);
      if (!membership || membership.roomId !== payload?.roomId) return;
      const room = rooms.get(membership.roomId);
      if (!room) return;
      if (room.state.currentTurn !== membership.seat) return;
      if (room.state.phase === 'shooting' || room.state.phase === 'game_over') return;

      const aim = payload.aim;
      if (!aim || typeof aim.angle !== 'number' || typeof aim.power !== 'number') return;

      const safeAim: AimState = {
        angle: aim.angle,
        power: clamp(aim.power, 0, 1),
        spin: {
          x: clamp(Number(aim.spin?.x) || 0, -1, 1),
          y: clamp(Number(aim.spin?.y) || 0, -1, 1),
        },
        calledPocket:
          typeof aim.calledPocket === 'number' && aim.calledPocket >= 0 && aim.calledPocket <= 5
            ? aim.calledPocket
            : null,
      };

      socket.to(room.roomId).emit('aim:updated', { seat: membership.seat, aim: safeAim });
    });

    socket.on('pocket:call', (payload: { roomId?: string; pocketId?: number }) => {
      const membership = socketToRoom.get(socket.id);
      if (!membership || membership.roomId !== payload?.roomId) return;
      const room = rooms.get(membership.roomId);
      if (!room || room.state.currentTurn !== membership.seat) return;
      if (room.state.phase === 'shooting' || room.state.phase === 'game_over') return;

      const pid = payload.pocketId;
      if (typeof pid !== 'number' || pid < 0 || pid > 5) return;

      room.state.calledPocket = pid;
      io.to(room.roomId).emit('room:state', room.state);
    });

    socket.on('cueball:move', (payload: { roomId?: string; x?: number; y?: number; confirm?: boolean }) => {
      const membership = socketToRoom.get(socket.id);
      if (!membership || membership.roomId !== payload?.roomId) return;
      const room = rooms.get(membership.roomId);
      if (!room || room.state.currentTurn !== membership.seat) return;
      if (room.state.phase !== 'ball_in_hand' && !room.state.isBreak) return;

      const rawX = Number(payload.x);
      const rawY = Number(payload.y);
      if (!Number.isFinite(rawX) || !Number.isFinite(rawY)) return;

      const kitchenOnly = room.state.isBreak ? true : room.state.kitchenOnly;
      const pos = isValidCueBallPosition(room.state.balls, rawX, rawY, kitchenOnly)
        ? { x: rawX, y: rawY }
        : findValidCueBallPosition(room.state.balls, rawX, rawY, kitchenOnly);

      const cue = room.state.balls.find((b) => b.id === 0);
      if (cue) {
        cue.x = pos.x;
        cue.y = pos.y;
        cue.pocketed = false;
        cue.pocketId = null;
        cue.vx = 0;
        cue.vy = 0;
      }

      if (payload.confirm && room.state.phase === 'ball_in_hand') {
        room.state.phase = 'aiming';
        io.to(room.roomId).emit('room:state', room.state);
      } else {
        socket.to(room.roomId).emit('cueball:updated', { x: pos.x, y: pos.y });
      }
    });

    socket.on('shot:fire', (payload: { roomId?: string; shot?: ShotParams }) => {
      const membership = socketToRoom.get(socket.id);
      if (!membership || membership.roomId !== payload?.roomId) return;
      const room = rooms.get(membership.roomId);
      if (!room) return;
      if (room.state.currentTurn !== membership.seat) return;
      if (!room.state.players[0].connected || !room.state.players[1].connected) return;
      if (room.state.phase !== 'aiming' && !(room.state.phase === 'ball_in_hand' && room.state.isBreak)) {
        return;
      }

      const rawShot = payload.shot;
      if (!rawShot || !Number.isFinite(rawShot.angle) || !Number.isFinite(rawShot.power)) return;

      const shot: ShotParams = {
        angle: rawShot.angle,
        power: clamp(rawShot.power, 0.05, 1),
        spin: {
          x: clamp(Number(rawShot.spin?.x) || 0, -1, 1),
          y: clamp(Number(rawShot.spin?.y) || 0, -1, 1),
        },
        calledPocket:
          typeof rawShot.calledPocket === 'number' && rawShot.calledPocket >= 0 && rawShot.calledPocket <= 5
            ? rawShot.calledPocket
            : room.state.calledPocket,
      };

      // Stop turn clock during physics simulation
      clearRoomTimers(room);
      room.state.phase = 'shooting';
      room.state.turnDeadlineMs = null;

      const ballsBefore = cloneBalls(room.state.balls);
      const ballsSim = cloneBalls(room.state.balls);
      const ctx = applyShotImpulse(ballsSim, shot);

      // Run exact deterministic server simulation to determine duration and outcome
      const maxSteps = Math.ceil(16 / FIXED_DT);
      let stepsRun = 0;
      for (let s = 0; s < maxSteps; s++) {
        stepsRun++;
        const moving = stepPhysics(ballsSim, ctx, FIXED_DT);
        if (!moving) break;
      }
      for (const b of ballsSim) {
        b.vx = 0;
        b.vy = 0;
      }

      const resolution = evaluateShot({
        ballsBefore,
        ballsAfter: ballsSim,
        telemetry: ctx.telemetry,
        currentTurn: room.state.currentTurn,
        playerGroups: [room.state.players[0].group, room.state.players[1].group],
        isBreak: room.state.isBreak,
        calledPocket: shot.calledPocket,
      });

      // Broadcast shot immediately so both clients animate 60fps in lockstep
      io.to(room.roomId).emit('shot:fired', {
        seat: membership.seat,
        shot,
        ballsBefore,
      });

      const simDurationMs = clamp(Math.round(stepsRun * FIXED_DT * 1000) + 220, 450, 14000);

      room.shotTimer = setTimeout(() => {
        if (!rooms.has(room.roomId)) return;

        room.state.balls = ballsSim;
        room.state.players[0].group = resolution.playerGroups[0];
        room.state.players[1].group = resolution.playerGroups[1];
        room.state.isBreak = resolution.isBreak;
        room.state.kitchenOnly = resolution.kitchenOnly;
        room.state.calledPocket = null;
        room.state.shotCount += 1;
        room.state.lastBanner = resolution.bannerMessage;

        if (resolution.winnerSeat !== null) {
          room.state.phase = 'game_over';
          room.state.winnerSeat = resolution.winnerSeat;
          room.state.winReason = resolution.winReason;
          room.state.turnDeadlineMs = null;
        } else {
          room.state.currentTurn = resolution.nextTurn;
          room.state.phase = resolution.ballInHand ? 'ball_in_hand' : 'aiming';
          scheduleTurnTimer(room);
        }

        io.to(room.roomId).emit('turn:resolved', {
          state: room.state,
          resolution,
        });
      }, simDurationMs);
    });

    socket.on('chat:emote', (payload: { roomId?: string; message?: string }) => {
      const membership = socketToRoom.get(socket.id);
      if (!membership || membership.roomId !== payload?.roomId) return;
      const room = rooms.get(membership.roomId);
      if (!room) return;
      if (typeof payload.message !== 'string' || !ALLOWED_EMOTES.has(payload.message)) return;

      const event: ChatEmotePayload = {
        seat: membership.seat,
        name: room.state.players[membership.seat].name,
        message: payload.message,
        timestamp: Date.now(),
      };
      io.to(room.roomId).emit('chat:emoted', event);
    });

    socket.on('rematch:vote', (payload: { roomId?: string }) => {
      const membership = socketToRoom.get(socket.id);
      if (!membership || membership.roomId !== payload?.roomId) return;
      const room = rooms.get(membership.roomId);
      if (!room || room.state.phase !== 'game_over') return;
      if (!room.state.players[0].connected || !room.state.players[1].connected) return;

      if (!room.state.rematchVotes.includes(membership.seat)) {
        room.state.rematchVotes.push(membership.seat);
      }

      if (room.state.rematchVotes.length === 2) {
        const nextBreaker: PlayerSeat = room.state.winnerSeat === 0 ? 1 : 0;
        const p0: PlayerInfo = { ...room.state.players[0], group: null };
        const p1: PlayerInfo = { ...room.state.players[1], group: null };
        room.state = createInitialRoomState(room.roomId, p0, p1, room.state.theme, nextBreaker);
        scheduleTurnTimer(room);
      }

      io.to(room.roomId).emit('room:state', room.state);
    });

    socket.on('disconnect', () => {
      removeFromQueue(socket.id);
      leaveCurrentRoom(socket.id);
      broadcastLobbyStats();
    });
  });

  if (!IS_PROD) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`8 Ball Pool Arena server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
