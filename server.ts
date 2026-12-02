import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { Server as SocketIOServer } from 'socket.io';
import { createServer as createViteServer } from 'vite';

import {
  TICK_INTERVAL_MS,
  TURN_DURATION_SEC,
} from './src/shared/types.ts';
import type {
  AimState,
  ChatEmotePayload,
  CueSkinId,
  GameStateSnapshot,
  PhysicsTickPayload,
  PlayerInfo,
  PlayerSeat,
  ShotParams,
  SoundEvent,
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
const SUBSTEPS_PER_60HZ_TICK = 4; // 4 * (1/240s) = exact 1/60s per tick

interface ServerRoom {
  roomId: string;
  state: GameStateSnapshot;
  sockets: [string | null, string | null];
  turnTimer: ReturnType<typeof setTimeout> | null;
  physicsInterval: ReturnType<typeof setInterval> | null;
  tickSeq: number;
  createdAt: number;
}

const rooms = new Map<string, ServerRoom>();
const socketToRoom = new Map<string, { roomId: string; seat: PlayerSeat }>();

function sanitizeName(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim().slice(0, 18);
  return trimmed.length > 0 ? trimmed : fallback;
}

function sanitizeTheme(raw: unknown): TableTheme {
  if (
    raw === 'blue' ||
    raw === 'green' ||
    raw === 'burgundy' ||
    raw === 'obsidian' ||
    raw === 'purple'
  ) {
    return raw;
  }
  return 'blue';
}

function sanitizeCueSkin(raw: unknown): CueSkinId {
  if (
    raw === 'classic' ||
    raw === 'carbon' ||
    raw === 'royal_gold' ||
    raw === 'emerald_viper' ||
    raw === 'neon_cyber' ||
    raw === 'dragon_ivory'
  ) {
    return raw;
  }
  return 'classic';
}

function sanitizeBetAmount(raw: unknown): number {
  const allowed = [0, 50, 100, 250, 500, 1000];
  if (typeof raw === 'number' && allowed.includes(raw)) return raw;
  return 0;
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
  breakerSeat: PlayerSeat = 0,
  betAmount = 0
): GameStateSnapshot {
  const seed = Math.floor(Math.random() * 1_000_000) + 1;
  return {
    roomId,
    mode: 'online',
    theme,
    phase: 'aiming',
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
      : `Share room code ${roomId} to start`,
    turnDeadlineMs: p1.connected ? Date.now() + TURN_DURATION_SEC * 1000 : null,
    turnDurationSec: TURN_DURATION_SEC,
    shotCount: 0,
    rematchVotes: [],
    betAmount,
  };
}

function clearRoomTimers(room: ServerRoom): void {
  if (room.turnTimer) {
    clearTimeout(room.turnTimer);
    room.turnTimer = null;
  }
  if (room.physicsInterval) {
    clearInterval(room.physicsInterval);
    room.physicsInterval = null;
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
      tickRateHz: 60,
      activeRooms: rooms.size,
    });
  });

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
      return;
    }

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
  }

  io.on('connection', (socket) => {
    socket.on(
      'room:create',
      (payload: { name?: string; theme?: TableTheme; cueSkin?: CueSkinId; betAmount?: number }) => {
        leaveCurrentRoom(socket.id);

        const roomId = generateRoomCode();
        const name = sanitizeName(payload?.name, 'Player 1');
        const theme = sanitizeTheme(payload?.theme);
        const cueSkin = sanitizeCueSkin(payload?.cueSkin);
        const betAmount = sanitizeBetAmount(payload?.betAmount);

        const p0: PlayerInfo = {
          seat: 0,
          id: socket.id,
          name,
          avatarColor: pickAvatarColor(name + socket.id),
          group: null,
          isBot: false,
          cueSkin,
          connected: true,
        };
        const p1: PlayerInfo = {
          seat: 1,
          id: '',
          name: 'Waiting for opponent...',
          avatarColor: '#475569',
          group: null,
          isBot: false,
          cueSkin: 'classic',
          connected: false,
        };

        const state = createInitialRoomState(roomId, p0, p1, theme, 0, betAmount);
        const room: ServerRoom = {
          roomId,
          state,
          sockets: [socket.id, null],
          turnTimer: null,
          physicsInterval: null,
          tickSeq: 0,
          createdAt: Date.now(),
        };

        rooms.set(roomId, room);
        socketToRoom.set(socket.id, { roomId, seat: 0 });
        socket.join(roomId);

        socket.emit('room:created', { roomId, seat: 0 as PlayerSeat, state: room.state });
      }
    );

    socket.on('room:join', (payload: { roomId?: string; name?: string; cueSkin?: CueSkinId }) => {
      const code = typeof payload?.roomId === 'string' ? payload.roomId.trim().toUpperCase() : '';
      const room = rooms.get(code);
      if (!room) {
        socket.emit('room:error', {
          message: `Room "${code}" not found. Check the code and try again.`,
        });
        return;
      }

      if (room.sockets[1] !== null && room.sockets[1] !== socket.id) {
        socket.emit('room:error', { message: `Room "${code}" is already full.` });
        return;
      }

      leaveCurrentRoom(socket.id);

      const name = sanitizeName(payload?.name, 'Player 2');
      const cueSkin = sanitizeCueSkin(payload?.cueSkin);
      room.sockets[1] = socket.id;
      room.state.players[1] = {
        seat: 1,
        id: socket.id,
        name,
        avatarColor: pickAvatarColor(name + socket.id),
        group: null,
        isBot: false,
        cueSkin,
        connected: true,
      };

      room.state.lastBanner = `${room.state.players[room.state.currentTurn].name} to break`;
      socketToRoom.set(socket.id, { roomId: code, seat: 1 });
      socket.join(code);

      scheduleTurnTimer(room);

      socket.emit('room:joined', { roomId: code, seat: 1 as PlayerSeat, state: room.state });
      io.to(code).emit('room:state', room.state);
    });

    socket.on('room:leave', () => {
      const membership = socketToRoom.get(socket.id);
      if (membership) {
        socket.leave(membership.roomId);
      }
      leaveCurrentRoom(socket.id);
    });

    // 60Hz live aiming & cue pullback relay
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

    socket.on(
      'cueball:move',
      (payload: { roomId?: string; x?: number; y?: number; confirm?: boolean }) => {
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
      }
    );

    // Authoritative 60Hz Socket.IO shot simulation loop
    socket.on('shot:fire', (payload: { roomId?: string; shot?: ShotParams }) => {
      const membership = socketToRoom.get(socket.id);
      if (!membership || membership.roomId !== payload?.roomId) return;
      const room = rooms.get(membership.roomId);
      if (!room) return;
      if (room.state.currentTurn !== membership.seat) return;
      if (!room.state.players[0].connected || !room.state.players[1].connected) return;
      if (
        room.state.phase !== 'aiming' &&
        !(room.state.phase === 'ball_in_hand' && room.state.isBreak)
      ) {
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
          typeof rawShot.calledPocket === 'number' &&
          rawShot.calledPocket >= 0 &&
          rawShot.calledPocket <= 5
            ? rawShot.calledPocket
            : room.state.calledPocket,
      };

      clearRoomTimers(room);
      room.state.phase = 'shooting';
      room.state.turnDeadlineMs = null;

      const ballsBefore = cloneBalls(room.state.balls);
      const liveBalls = cloneBalls(room.state.balls);
      const physCtx = applyShotImpulse(liveBalls, shot);

      io.to(room.roomId).emit('shot:fired', {
        seat: membership.seat,
        shot,
        ballsBefore,
      });

      const maxTicks = 60 * 16; // max 16 seconds at 60Hz
      let ticksElapsed = 0;

      room.physicsInterval = setInterval(() => {
        if (!rooms.has(room.roomId)) {
          clearRoomTimers(room);
          return;
        }

        const tickSounds: SoundEvent[] = [];
        let stillMoving = true;

        for (let sub = 0; sub < SUBSTEPS_PER_60HZ_TICK; sub++) {
          stillMoving = stepPhysics(liveBalls, physCtx, FIXED_DT, tickSounds);
          if (!stillMoving) break;
        }

        ticksElapsed++;
        room.tickSeq++;

        const tickPayload: PhysicsTickPayload = {
          balls: liveBalls,
          sounds: tickSounds,
          seq: room.tickSeq,
        };
        io.to(room.roomId).emit('physics:tick', tickPayload);

        if (!stillMoving || ticksElapsed >= maxTicks) {
          clearRoomTimers(room);

          for (const b of liveBalls) {
            b.vx = 0;
            b.vy = 0;
          }

          const resolution = evaluateShot({
            ballsBefore,
            ballsAfter: liveBalls,
            telemetry: physCtx.telemetry,
            currentTurn: room.state.currentTurn,
            playerGroups: [room.state.players[0].group, room.state.players[1].group],
            isBreak: room.state.isBreak,
            calledPocket: shot.calledPocket,
          });

          room.state.balls = liveBalls;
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
        }
      }, TICK_INTERVAL_MS);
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
        room.state = createInitialRoomState(
          room.roomId,
          p0,
          p1,
          room.state.theme,
          nextBreaker,
          room.state.betAmount ?? 0
        );
        scheduleTurnTimer(room);
      }

      io.to(room.roomId).emit('room:state', room.state);
    });

    socket.on('disconnect', () => {
      leaveCurrentRoom(socket.id);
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
    console.log(`8 Ball Pool Arena 60Hz Socket.IO server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
