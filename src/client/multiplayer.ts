import { io, Socket } from 'socket.io-client';
import Peer from 'peerjs';
import type { DataConnection } from 'peerjs';

import {
  TICK_INTERVAL_MS,
  TURN_DURATION_SEC,
} from '../shared/types.ts';
import type {
  AimState,
  BallState,
  ChatEmotePayload,
  CueSkinId,
  GameStateSnapshot,
  PhysicsTickPayload,
  PlayerInfo,
  PlayerSeat,
  ShotParams,
  ShotResolution,
  SoundEvent,
  TableTheme,
} from '../shared/types.ts';
import {
  FIXED_DT,
  applyShotImpulse,
  clamp,
  cloneBalls,
  createInitialBalls,
  findValidCueBallPosition,
  isValidCueBallPosition,
  stepPhysics,
} from '../shared/physics.ts';
import { evaluateShot } from '../shared/rules.ts';

export type TransportMode = 'detecting' | 'socketio' | 'p2p';

export interface MultiplayerHandlers {
  onStatusChange?: (status: { ready: boolean; transport: TransportMode; busy: boolean }) => void;
  onRoomEntered?: (payload: { roomId: string; seat: PlayerSeat; state: GameStateSnapshot }) => void;
  onRoomState?: (state: GameStateSnapshot) => void;
  onRoomError?: (message: string) => void;
  onAimUpdated?: (payload: { seat: PlayerSeat; aim: AimState }) => void;
  onCueBallUpdated?: (payload: { x: number; y: number }) => void;
  onShotFired?: (payload: { seat: PlayerSeat; shot: ShotParams; ballsBefore: BallState[] }) => void;
  onPhysicsTick?: (payload: PhysicsTickPayload) => void;
  onTurnResolved?: (payload: { state: GameStateSnapshot; resolution: ShotResolution }) => void;
  onChatEmoted?: (payload: ChatEmotePayload) => void;
}

type P2PMessage =
  | { type: 'room:join'; name: string; cueSkin?: CueSkinId }
  | { type: 'room:joined'; roomId: string; seat: PlayerSeat; state: GameStateSnapshot }
  | { type: 'room:state'; state: GameStateSnapshot }
  | { type: 'room:error'; message: string }
  | { type: 'aim:update'; seat: PlayerSeat; aim: AimState }
  | { type: 'cueball:move'; x: number; y: number; confirm?: boolean }
  | { type: 'cueball:updated'; x: number; y: number }
  | { type: 'pocket:call'; pocketId: number }
  | { type: 'shot:fire'; shot: ShotParams }
  | { type: 'shot:fired'; seat: PlayerSeat; shot: ShotParams; ballsBefore: BallState[] }
  | { type: 'physics:tick'; payload: PhysicsTickPayload }
  | { type: 'turn:resolved'; state: GameStateSnapshot; resolution: ShotResolution }
  | { type: 'chat:emote'; message: string }
  | { type: 'chat:emoted'; payload: ChatEmotePayload }
  | { type: 'rematch:vote' };

const PEER_PREFIX = 'pool8ball-arena-';
const SUBSTEPS_PER_60HZ_TICK = 4;
const AVATAR_COLORS = ['#F59E0B', '#38BDF8', '#10B981', '#F43F5E', '#A78BFA', '#FB923C'];

const PEER_CONFIG = {
  debug: 0,
  config: {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun2.l.google.com:19302' },
      { urls: 'stun:global.stun.twilio.com:3478' },
    ],
  },
};

function sanitizeName(raw: string, fallback: string): string {
  const trimmed = raw.trim().slice(0, 18);
  return trimmed.length > 0 ? trimmed : fallback;
}

function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

function pickAvatarColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

function createInitialP2PState(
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

/**
 * Unified 1v1 Room-Code Multiplayer Client (60Hz live sync).
 * - Uses Socket.IO (`server.ts`) when a Node backend is available (AI Studio, localhost, VITE_SOCKET_URL).
 * - Automatically falls back to WebSocket-signaled PeerJS P2P on static hosts like GitHub Pages.
 */
class MultiplayerClient {
  private handlers: MultiplayerHandlers = {};
  private transport: TransportMode = 'detecting';
  private ready = false;
  private busy = false;

  // Socket.IO state
  private socket: Socket | null = null;

  // P2P PeerJS state (for GitHub Pages static hosting)
  private peer: Peer | null = null;
  private conn: DataConnection | null = null;
  private p2pRole: 'host' | 'guest' | null = null;
  private p2pState: GameStateSnapshot | null = null;
  private p2pTurnTimer: ReturnType<typeof setTimeout> | null = null;
  private p2pPhysicsInterval: ReturnType<typeof setInterval> | null = null;
  private p2pTickSeq = 0;
  private p2pJoinTimeout: ReturnType<typeof setTimeout> | null = null;

  public setHandlers(handlers: MultiplayerHandlers): void {
    this.handlers = handlers;
    this.emitStatus();
  }

  private emitStatus(): void {
    this.handlers.onStatusChange?.({
      ready: this.ready,
      transport: this.transport,
      busy: this.busy,
    });
  }

  public async init(): Promise<void> {
    if (this.transport !== 'detecting') {
      this.emitStatus();
      return;
    }

    const customSocketUrl = (import.meta.env.VITE_SOCKET_URL as string | undefined)?.trim();
    if (customSocketUrl) {
      this.initSocketIO(customSocketUrl);
      return;
    }

    // Probe same-origin Express + Socket.IO server (fast 1.5s timeout)
    let hasBackend = false;
    try {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 1500);
      const res = await fetch('/api/health', {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      window.clearTimeout(timeout);
      if (res.ok) {
        const ct = res.headers.get('content-type') || '';
        if (ct.includes('application/json')) {
          const data = await res.json();
          if (data && data.status === 'ok') {
            hasBackend = true;
          }
        }
      }
    } catch {
      hasBackend = false;
    }

    if (hasBackend) {
      this.initSocketIO(undefined);
    } else {
      // Static hosting (GitHub Pages): use PeerJS WebSocket-signaled 1v1 sockets
      this.transport = 'p2p';
      this.ready = true;
      this.emitStatus();
    }
  }

  private initSocketIO(serverUrl: string | undefined): void {
    this.transport = 'socketio';
    const socket = io(serverUrl, {
      autoConnect: true,
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 600,
      reconnectionDelayMax: 4000,
      transports: ['websocket', 'polling'],
    });
    this.socket = socket;

    socket.on('connect', () => {
      this.ready = true;
      this.busy = false;
      this.emitStatus();
    });

    socket.on('disconnect', () => {
      this.ready = false;
      this.emitStatus();
    });

    socket.on('room:created', (payload: { roomId: string; seat: PlayerSeat; state: GameStateSnapshot }) => {
      this.busy = false;
      this.emitStatus();
      this.handlers.onRoomEntered?.(payload);
    });

    socket.on('room:joined', (payload: { roomId: string; seat: PlayerSeat; state: GameStateSnapshot }) => {
      this.busy = false;
      this.emitStatus();
      this.handlers.onRoomEntered?.(payload);
    });

    socket.on('room:state', (state: GameStateSnapshot) => {
      this.handlers.onRoomState?.(state);
    });

    socket.on('room:error', (payload: { message: string }) => {
      this.busy = false;
      this.emitStatus();
      this.handlers.onRoomError?.(payload.message);
    });

    socket.on('aim:updated', (payload: { seat: PlayerSeat; aim: AimState }) => {
      this.handlers.onAimUpdated?.(payload);
    });

    socket.on('cueball:updated', (payload: { x: number; y: number }) => {
      this.handlers.onCueBallUpdated?.(payload);
    });

    socket.on(
      'shot:fired',
      (payload: { seat: PlayerSeat; shot: ShotParams; ballsBefore: BallState[] }) => {
        this.handlers.onShotFired?.(payload);
      }
    );

    socket.on('physics:tick', (payload: PhysicsTickPayload) => {
      this.handlers.onPhysicsTick?.(payload);
    });

    socket.on('turn:resolved', (payload: { state: GameStateSnapshot; resolution: ShotResolution }) => {
      this.handlers.onTurnResolved?.(payload);
    });

    socket.on('chat:emoted', (payload: ChatEmotePayload) => {
      this.handlers.onChatEmoted?.(payload);
    });

    if (socket.connected) {
      this.ready = true;
    }
    this.emitStatus();
  }

  // ---------------- ROOM ACTIONS ----------------

  public createRoom(
    name: string,
    theme: TableTheme,
    cueSkin: CueSkinId = 'classic',
    betAmount = 0
  ): void {
    const cleanName = sanitizeName(name, 'Player 1');
    if (this.transport === 'socketio' && this.socket) {
      this.busy = true;
      this.emitStatus();
      this.socket.emit('room:create', { name: cleanName, theme, cueSkin, betAmount });
      return;
    }

    this.createP2PRoom(cleanName, theme, cueSkin, betAmount);
  }

  public joinRoom(roomCode: string, name: string, cueSkin: CueSkinId = 'classic'): void {
    const cleanCode = roomCode.trim().toUpperCase();
    const cleanName = sanitizeName(name, 'Player 2');
    if (!cleanCode || cleanCode.length < 4) {
      this.handlers.onRoomError?.('Please enter a valid 6-character room code.');
      return;
    }

    if (this.transport === 'socketio' && this.socket) {
      this.busy = true;
      this.emitStatus();
      this.socket.emit('room:join', { roomId: cleanCode, name: cleanName, cueSkin });
      return;
    }

    this.joinP2PRoom(cleanCode, cleanName, cueSkin);
  }

  public leaveRoom(): void {
    if (this.transport === 'socketio' && this.socket) {
      this.socket.emit('room:leave');
      this.busy = false;
      this.emitStatus();
      return;
    }

    this.cleanupP2P();
  }

  public sendAim(roomId: string, aim: AimState): void {
    if (this.transport === 'socketio' && this.socket) {
      this.socket.emit('aim:update', { roomId, aim });
      return;
    }

    if (this.conn && this.conn.open) {
      const seat: PlayerSeat = this.p2pRole === 'host' ? 0 : 1;
      this.sendP2P({ type: 'aim:update', seat, aim });
    }
  }

  public sendCueBallMove(roomId: string, x: number, y: number, confirm = false): void {
    if (this.transport === 'socketio' && this.socket) {
      this.socket.emit('cueball:move', { roomId, x, y, confirm });
      return;
    }

    if (this.p2pRole === 'host') {
      this.handleP2PHostCueBallMove(0, x, y, confirm);
    } else if (this.p2pRole === 'guest') {
      this.sendP2P({ type: 'cueball:move', x, y, confirm });
    }
  }

  public sendCallPocket(roomId: string, pocketId: number): void {
    if (this.transport === 'socketio' && this.socket) {
      this.socket.emit('pocket:call', { roomId, pocketId });
      return;
    }

    if (this.p2pRole === 'host') {
      this.handleP2PHostCallPocket(0, pocketId);
    } else if (this.p2pRole === 'guest') {
      this.sendP2P({ type: 'pocket:call', pocketId });
    }
  }

  public sendFireShot(roomId: string, shot: ShotParams): void {
    if (this.transport === 'socketio' && this.socket) {
      this.socket.emit('shot:fire', { roomId, shot });
      return;
    }

    if (this.p2pRole === 'host') {
      this.handleP2PHostFireShot(0, shot);
    } else if (this.p2pRole === 'guest') {
      this.sendP2P({ type: 'shot:fire', shot });
    }
  }

  public sendEmote(roomId: string, message: string): void {
    if (this.transport === 'socketio' && this.socket) {
      this.socket.emit('chat:emote', { roomId, message });
      return;
    }

    if (this.p2pRole === 'host') {
      this.handleP2PHostEmote(0, message);
    } else if (this.p2pRole === 'guest') {
      this.sendP2P({ type: 'chat:emote', message });
    }
  }

  public sendRematch(roomId: string): void {
    if (this.transport === 'socketio' && this.socket) {
      this.socket.emit('rematch:vote', { roomId });
      return;
    }

    if (this.p2pRole === 'host') {
      this.handleP2PHostRematch(0);
    } else if (this.p2pRole === 'guest') {
      this.sendP2P({ type: 'rematch:vote' });
    }
  }

  // ---------------- P2P 60HZ HOST & GUEST ENGINE (GITHUB PAGES) ----------------

  private clearP2PTimers(): void {
    if (this.p2pTurnTimer) {
      clearTimeout(this.p2pTurnTimer);
      this.p2pTurnTimer = null;
    }
    if (this.p2pPhysicsInterval) {
      clearInterval(this.p2pPhysicsInterval);
      this.p2pPhysicsInterval = null;
    }
    if (this.p2pJoinTimeout) {
      clearTimeout(this.p2pJoinTimeout);
      this.p2pJoinTimeout = null;
    }
  }

  private cleanupP2P(): void {
    this.clearP2PTimers();
    if (this.conn) {
      try {
        this.conn.close();
      } catch {
        // ignore
      }
      this.conn = null;
    }
    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // ignore
      }
      this.peer = null;
    }
    this.p2pRole = null;
    this.p2pState = null;
    this.busy = false;
    this.emitStatus();
  }

  private sendP2P(msg: P2PMessage): void {
    if (this.conn && this.conn.open) {
      try {
        this.conn.send(msg);
      } catch {
        // ignore send errors on closing channel
      }
    }
  }

  private createP2PRoom(
    hostName: string,
    theme: TableTheme,
    cueSkin: CueSkinId,
    betAmount: number
  ): void {
    this.cleanupP2P();
    this.busy = true;
    this.emitStatus();

    const roomId = generateRoomCode();
    const peerId = `${PEER_PREFIX}${roomId}`;
    const peer = new Peer(peerId, PEER_CONFIG);
    this.peer = peer;
    this.p2pRole = 'host';

    peer.on('open', () => {
      if (this.peer !== peer) return;
      const p0: PlayerInfo = {
        seat: 0,
        id: peerId,
        name: hostName,
        avatarColor: pickAvatarColor(hostName + roomId),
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

      const state = createInitialP2PState(roomId, p0, p1, theme, 0, betAmount);
      this.p2pState = state;
      this.busy = false;
      this.emitStatus();
      this.handlers.onRoomEntered?.({ roomId, seat: 0, state });
    });

    peer.on('connection', (incomingConn) => {
      if (this.peer !== peer || !this.p2pState) return;

      // Reject second guest if room already full
      if (this.conn && this.conn.open) {
        incomingConn.on('open', () => {
          incomingConn.send({
            type: 'room:error',
            message: `Room "${roomId}" is already full.`,
          } satisfies P2PMessage);
          window.setTimeout(() => incomingConn.close(), 150);
        });
        return;
      }

      this.conn = incomingConn;

      incomingConn.on('data', (raw) => {
        if (this.conn !== incomingConn) return;
        this.handleP2PHostMessage(raw as P2PMessage);
      });

      incomingConn.on('close', () => {
        if (this.conn !== incomingConn) return;
        this.conn = null;
        if (!this.p2pState) return;

        const st = this.p2pState;
        st.players[1].connected = false;
        if (st.phase !== 'game_over' && st.players[1].id !== '') {
          this.clearP2PTimers();
          st.phase = 'game_over';
          st.winnerSeat = 0;
          st.winReason = `${st.players[1].name} disconnected`;
          st.lastBanner = `${st.players[0].name} wins by forfeit`;
          st.turnDeadlineMs = null;
          this.handlers.onRoomState?.({ ...st });
        }
      });
    });

    peer.on('error', (err) => {
      if (this.peer !== peer) return;
      this.busy = false;
      this.emitStatus();
      if (err.type === 'unavailable-id') {
        // Rare collision, retry with fresh code
        this.createP2PRoom(hostName, theme, cueSkin, betAmount);
        return;
      }
      this.handlers.onRoomError?.('Could not open online room. Please check your connection and try again.');
    });
  }

  private joinP2PRoom(roomId: string, guestName: string, cueSkin: CueSkinId): void {
    this.cleanupP2P();
    this.busy = true;
    this.emitStatus();

    const peer = new Peer(PEER_CONFIG);
    this.peer = peer;
    this.p2pRole = 'guest';

    this.p2pJoinTimeout = setTimeout(() => {
      if (this.peer === peer && this.busy) {
        this.cleanupP2P();
        this.handlers.onRoomError?.(
          `Could not reach room "${roomId}". Make sure your friend has the room open.`
        );
      }
    }, 10000);

    peer.on('open', () => {
      if (this.peer !== peer) return;
      const conn = peer.connect(`${PEER_PREFIX}${roomId}`, {
        reliable: true,
        serialization: 'json',
      });
      this.conn = conn;

      conn.on('open', () => {
        if (this.conn !== conn) return;
        this.sendP2P({ type: 'room:join', name: guestName, cueSkin });
      });

      conn.on('data', (raw) => {
        if (this.conn !== conn) return;
        this.handleP2PGuestMessage(raw as P2PMessage);
      });

      conn.on('close', () => {
        if (this.conn !== conn) return;
        this.conn = null;
        if (this.busy) {
          this.cleanupP2P();
          this.handlers.onRoomError?.(`Room "${roomId}" closed or unavailable.`);
        } else if (this.p2pState && this.p2pState.phase !== 'game_over') {
          const st: GameStateSnapshot = {
            ...this.p2pState,
            phase: 'game_over',
            winnerSeat: 1,
            winReason: `${this.p2pState.players[0].name} disconnected`,
            lastBanner: `${this.p2pState.players[1].name} wins by forfeit`,
            turnDeadlineMs: null,
            players: [
              { ...this.p2pState.players[0], connected: false },
              { ...this.p2pState.players[1] },
            ],
          };
          this.p2pState = st;
          this.handlers.onRoomState?.(st);
        }
      });

      conn.on('error', () => {
        if (this.conn !== conn) return;
        this.cleanupP2P();
        this.handlers.onRoomError?.(`Connection to room "${roomId}" failed.`);
      });
    });

    peer.on('error', (err) => {
      if (this.peer !== peer) return;
      this.cleanupP2P();
      if (err.type === 'peer-unavailable') {
        this.handlers.onRoomError?.(
          `Room "${roomId}" not found. Double-check the 6-character code.`
        );
      } else {
        this.handlers.onRoomError?.('Unable to connect online. Please try again.');
      }
    });
  }

  private scheduleP2PHostTurnTimer(): void {
    if (this.p2pTurnTimer) {
      clearTimeout(this.p2pTurnTimer);
      this.p2pTurnTimer = null;
    }
    const st = this.p2pState;
    if (
      !st ||
      st.phase === 'game_over' ||
      st.phase === 'shooting' ||
      !st.players[0].connected ||
      !st.players[1].connected
    ) {
      if (st) st.turnDeadlineMs = null;
      return;
    }

    st.turnDeadlineMs = Date.now() + st.turnDurationSec * 1000;
    this.p2pTurnTimer = setTimeout(() => {
      if (!this.p2pState || this.p2pState.phase === 'game_over' || this.p2pState.phase === 'shooting') {
        return;
      }
      const nextSeat: PlayerSeat = this.p2pState.currentTurn === 0 ? 1 : 0;
      this.p2pState.currentTurn = nextSeat;
      this.p2pState.phase = 'ball_in_hand';
      this.p2pState.kitchenOnly = false;
      this.p2pState.calledPocket = null;
      this.p2pState.lastBanner = `Shot clock expired · ${this.p2pState.players[nextSeat].name} gets Ball in Hand`;
      this.scheduleP2PHostTurnTimer();
      this.broadcastP2PState();
    }, st.turnDurationSec * 1000);
  }

  private broadcastP2PState(): void {
    if (!this.p2pState) return;
    const snap: GameStateSnapshot = {
      ...this.p2pState,
      balls: cloneBalls(this.p2pState.balls),
      players: [{ ...this.p2pState.players[0] }, { ...this.p2pState.players[1] }],
      rematchVotes: [...this.p2pState.rematchVotes],
    };
    this.handlers.onRoomState?.(snap);
    this.sendP2P({ type: 'room:state', state: snap });
  }

  private handleP2PHostMessage(msg: P2PMessage): void {
    const st = this.p2pState;
    if (!st) return;

    if (msg.type === 'room:join') {
      const guestName = sanitizeName(msg.name, 'Player 2');
      st.players[1] = {
        seat: 1,
        id: 'guest',
        name: guestName,
        avatarColor: pickAvatarColor(guestName + (st.roomId || '')),
        group: null,
        isBot: false,
        cueSkin: msg.cueSkin ?? 'classic',
        connected: true,
      };
      st.lastBanner = `${st.players[st.currentTurn].name} to break`;
      this.scheduleP2PHostTurnTimer();

      const snap: GameStateSnapshot = {
        ...st,
        balls: cloneBalls(st.balls),
        players: [{ ...st.players[0] }, { ...st.players[1] }],
      };
      this.sendP2P({ type: 'room:joined', roomId: st.roomId || '', seat: 1, state: snap });
      this.handlers.onRoomState?.(snap);
    } else if (msg.type === 'aim:update') {
      if (st.currentTurn !== 1 || st.phase === 'shooting' || st.phase === 'game_over') return;
      this.handlers.onAimUpdated?.({ seat: 1, aim: msg.aim });
    } else if (msg.type === 'cueball:move') {
      this.handleP2PHostCueBallMove(1, msg.x, msg.y, Boolean(msg.confirm));
    } else if (msg.type === 'pocket:call') {
      this.handleP2PHostCallPocket(1, msg.pocketId);
    } else if (msg.type === 'shot:fire') {
      this.handleP2PHostFireShot(1, msg.shot);
    } else if (msg.type === 'chat:emote') {
      this.handleP2PHostEmote(1, msg.message);
    } else if (msg.type === 'rematch:vote') {
      this.handleP2PHostRematch(1);
    }
  }

  private handleP2PHostCueBallMove(
    seat: PlayerSeat,
    rawX: number,
    rawY: number,
    confirm: boolean
  ): void {
    const st = this.p2pState;
    if (!st || st.currentTurn !== seat) return;
    if (st.phase !== 'ball_in_hand' && !st.isBreak) return;

    const kitchenOnly = st.isBreak ? true : st.kitchenOnly;
    const pos = isValidCueBallPosition(st.balls, rawX, rawY, kitchenOnly)
      ? { x: rawX, y: rawY }
      : findValidCueBallPosition(st.balls, rawX, rawY, kitchenOnly);

    const cue = st.balls.find((b) => b.id === 0);
    if (cue) {
      cue.x = pos.x;
      cue.y = pos.y;
      cue.pocketed = false;
      cue.pocketId = null;
      cue.vx = 0;
      cue.vy = 0;
    }

    if (confirm && st.phase === 'ball_in_hand') {
      st.phase = 'aiming';
      this.broadcastP2PState();
    } else if (seat === 0) {
      this.sendP2P({ type: 'cueball:updated', x: pos.x, y: pos.y });
    } else {
      this.handlers.onCueBallUpdated?.({ x: pos.x, y: pos.y });
    }
  }

  private handleP2PHostCallPocket(seat: PlayerSeat, pocketId: number): void {
    const st = this.p2pState;
    if (!st || st.currentTurn !== seat || st.phase === 'shooting' || st.phase === 'game_over') return;
    if (pocketId < 0 || pocketId > 5) return;
    st.calledPocket = pocketId;
    this.broadcastP2PState();
  }

  private handleP2PHostFireShot(seat: PlayerSeat, rawShot: ShotParams): void {
    const st = this.p2pState;
    if (!st || st.currentTurn !== seat) return;
    if (!st.players[0].connected || !st.players[1].connected) return;
    if (st.phase !== 'aiming' && !(st.phase === 'ball_in_hand' && st.isBreak)) return;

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
          : st.calledPocket,
    };

    this.clearP2PTimers();
    st.phase = 'shooting';
    st.turnDeadlineMs = null;

    const ballsBefore = cloneBalls(st.balls);
    const liveBalls = cloneBalls(st.balls);
    const physCtx = applyShotImpulse(liveBalls, shot);

    this.handlers.onShotFired?.({ seat, shot, ballsBefore });
    this.sendP2P({ type: 'shot:fired', seat, shot, ballsBefore });

    const maxTicks = 60 * 16;
    let ticksElapsed = 0;

    // Authoritative 60Hz host physics loop streaming 60 updates/sec to both players
    this.p2pPhysicsInterval = setInterval(() => {
      if (!this.p2pState) {
        this.clearP2PTimers();
        return;
      }

      const tickSounds: SoundEvent[] = [];
      let stillMoving = true;

      for (let sub = 0; sub < SUBSTEPS_PER_60HZ_TICK; sub++) {
        stillMoving = stepPhysics(liveBalls, physCtx, FIXED_DT, tickSounds);
        if (!stillMoving) break;
      }

      ticksElapsed++;
      this.p2pTickSeq++;

      const payload: PhysicsTickPayload = {
        balls: cloneBalls(liveBalls),
        sounds: tickSounds,
        seq: this.p2pTickSeq,
      };
      this.handlers.onPhysicsTick?.(payload);
      this.sendP2P({ type: 'physics:tick', payload });

      if (!stillMoving || ticksElapsed >= maxTicks) {
        this.clearP2PTimers();

        for (const b of liveBalls) {
          b.vx = 0;
          b.vy = 0;
        }

        const resolution = evaluateShot({
          ballsBefore,
          ballsAfter: liveBalls,
          telemetry: physCtx.telemetry,
          currentTurn: st.currentTurn,
          playerGroups: [st.players[0].group, st.players[1].group],
          isBreak: st.isBreak,
          calledPocket: shot.calledPocket,
        });

        st.balls = liveBalls;
        st.players[0].group = resolution.playerGroups[0];
        st.players[1].group = resolution.playerGroups[1];
        st.isBreak = resolution.isBreak;
        st.kitchenOnly = resolution.kitchenOnly;
        st.calledPocket = null;
        st.shotCount += 1;
        st.lastBanner = resolution.bannerMessage;

        if (resolution.winnerSeat !== null) {
          st.phase = 'game_over';
          st.winnerSeat = resolution.winnerSeat;
          st.winReason = resolution.winReason;
          st.turnDeadlineMs = null;
        } else {
          st.currentTurn = resolution.nextTurn;
          st.phase = resolution.ballInHand ? 'ball_in_hand' : 'aiming';
          this.scheduleP2PHostTurnTimer();
        }

        const finalSnap: GameStateSnapshot = {
          ...st,
          balls: cloneBalls(st.balls),
          players: [{ ...st.players[0] }, { ...st.players[1] }],
          rematchVotes: [...st.rematchVotes],
        };
        this.handlers.onTurnResolved?.({ state: finalSnap, resolution });
        this.sendP2P({ type: 'turn:resolved', state: finalSnap, resolution });
      }
    }, TICK_INTERVAL_MS);
  }

  private handleP2PHostEmote(seat: PlayerSeat, message: string): void {
    const st = this.p2pState;
    if (!st) return;
    const payload: ChatEmotePayload = {
      seat,
      name: st.players[seat].name,
      message,
      timestamp: Date.now(),
    };
    this.handlers.onChatEmoted?.(payload);
    this.sendP2P({ type: 'chat:emoted', payload });
  }

  private handleP2PHostRematch(seat: PlayerSeat): void {
    const st = this.p2pState;
    if (!st || st.phase !== 'game_over') return;
    if (!st.players[0].connected || !st.players[1].connected) return;

    if (!st.rematchVotes.includes(seat)) {
      st.rematchVotes.push(seat);
    }

    if (st.rematchVotes.length === 2) {
      const nextBreaker: PlayerSeat = st.winnerSeat === 0 ? 1 : 0;
      const p0: PlayerInfo = { ...st.players[0], group: null };
      const p1: PlayerInfo = { ...st.players[1], group: null };
      this.p2pState = createInitialP2PState(
        st.roomId || '',
        p0,
        p1,
        st.theme,
        nextBreaker,
        st.betAmount ?? 0
      );
      this.scheduleP2PHostTurnTimer();
    }

    this.broadcastP2PState();
  }

  private handleP2PGuestMessage(msg: P2PMessage): void {
    if (msg.type === 'room:joined') {
      if (this.p2pJoinTimeout) {
        clearTimeout(this.p2pJoinTimeout);
        this.p2pJoinTimeout = null;
      }
      this.busy = false;
      this.p2pState = msg.state;
      this.emitStatus();
      this.handlers.onRoomEntered?.({ roomId: msg.roomId, seat: msg.seat, state: msg.state });
    } else if (msg.type === 'room:error') {
      this.cleanupP2P();
      this.handlers.onRoomError?.(msg.message);
    } else if (msg.type === 'room:state') {
      this.p2pState = msg.state;
      this.handlers.onRoomState?.(msg.state);
    } else if (msg.type === 'aim:update') {
      this.handlers.onAimUpdated?.({ seat: msg.seat, aim: msg.aim });
    } else if (msg.type === 'cueball:updated') {
      this.handlers.onCueBallUpdated?.({ x: msg.x, y: msg.y });
    } else if (msg.type === 'shot:fired') {
      this.handlers.onShotFired?.({
        seat: msg.seat,
        shot: msg.shot,
        ballsBefore: msg.ballsBefore,
      });
    } else if (msg.type === 'physics:tick') {
      this.handlers.onPhysicsTick?.(msg.payload);
    } else if (msg.type === 'turn:resolved') {
      this.p2pState = msg.state;
      this.handlers.onTurnResolved?.({ state: msg.state, resolution: msg.resolution });
    } else if (msg.type === 'chat:emoted') {
      this.handlers.onChatEmoted?.(msg.payload);
    }
  }
}

export const multiplayerClient = new MultiplayerClient();
