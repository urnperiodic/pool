import { useCallback, useEffect, useRef, useState } from 'react';
import { TURN_DURATION_SEC } from './shared/types.ts';
import type {
  AimState,
  BallState,
  BotDifficulty,
  ChatEmotePayload,
  GameStateSnapshot,
  PlayerSeat,
  ShotParams,
  ShotResolution,
  TableTheme,
} from './shared/types.ts';
import { createInitialBalls } from './shared/physics.ts';
import { getSocket } from './client/socket.ts';
import { soundEngine } from './client/sound.ts';
import { LobbyScreen } from './client/components/LobbyScreen.tsx';
import { PoolArena } from './client/components/PoolArena.tsx';

const BOT_NAMES: Record<BotDifficulty, string> = {
  rookie: 'London Rookie Bot',
  pro: 'Sydney Pro Bot',
  master: 'Tokyo Master Bot',
};

function createLocalMatchState(
  mode: 'bot' | 'local',
  playerName: string,
  theme: TableTheme,
  difficulty: BotDifficulty = 'pro'
): GameStateSnapshot {
  const cleanName = playerName.trim() || 'Player 1';
  const seed = Math.floor(Math.random() * 1_000_000) + 1;
  return {
    roomId: null,
    mode,
    theme,
    phase: 'aiming',
    balls: createInitialBalls(seed),
    players: [
      {
        seat: 0,
        id: 'local-0',
        name: cleanName,
        avatarColor: '#F59E0B',
        group: null,
        isBot: false,
        connected: true,
      },
      {
        seat: 1,
        id: mode === 'bot' ? `bot-${difficulty}` : 'local-1',
        name: mode === 'bot' ? BOT_NAMES[difficulty] : 'Player 2',
        avatarColor: mode === 'bot' ? '#10B981' : '#38BDF8',
        group: null,
        isBot: mode === 'bot',
        difficulty: mode === 'bot' ? difficulty : undefined,
        connected: true,
      },
    ],
    currentTurn: 0,
    isBreak: true,
    kitchenOnly: true,
    calledPocket: null,
    winnerSeat: null,
    winReason: null,
    lastBanner: `${cleanName} to break`,
    turnDeadlineMs: null,
    turnDurationSec: TURN_DURATION_SEC,
    shotCount: 0,
    rematchVotes: [],
  };
}

export default function App() {
  const [playerName, setPlayerName] = useState<string>(() => {
    try {
      return localStorage.getItem('pool_player_name') || 'CueMaster';
    } catch {
      return 'CueMaster';
    }
  });
  const [theme, setTheme] = useState<TableTheme>('blue');
  const [muted, setMuted] = useState(false);

  // Socket & lobby telemetry
  const [socketConnected, setSocketConnected] = useState(false);
  const [onlineStats, setOnlineStats] = useState({
    onlineCount: 1,
    queueCount: 0,
    activeRooms: 0,
  });
  const [searchingQueue, setSearchingQueue] = useState(false);
  const [roomError, setRoomError] = useState<string | null>(null);

  // Initial room code from URL (?room=XXXXXX)
  const [initialRoomCode] = useState<string>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      return (params.get('room') || '').trim().toUpperCase().slice(0, 8);
    } catch {
      return '';
    }
  });

  // Active match state
  const [gameState, setGameState] = useState<GameStateSnapshot | null>(null);
  const [mySeat, setMySeat] = useState<PlayerSeat | null>(null);
  const [botDifficulty, setBotDifficulty] = useState<BotDifficulty>('pro');

  // Online real-time updates
  const [remoteAim, setRemoteAim] = useState<AimState | null>(null);
  const [incomingShot, setIncomingShot] = useState<{
    seat: PlayerSeat;
    shot: ShotParams;
    ballsBefore: BallState[];
    seq: number;
  } | null>(null);
  const [recentEmote, setRecentEmote] = useState<ChatEmotePayload | null>(null);
  const shotSeqRef = useRef(0);
  const mySeatRef = useRef<PlayerSeat | null>(null);
  mySeatRef.current = mySeat;

  useEffect(() => {
    try {
      localStorage.setItem('pool_player_name', playerName);
    } catch {
      // ignore storage quota errors
    }
  }, [playerName]);

  // Wire up Socket.IO event listeners
  useEffect(() => {
    const socket = getSocket();

    const onConnect = () => setSocketConnected(true);
    const onDisconnect = () => {
      setSocketConnected(false);
      setSearchingQueue(false);
    };

    const onLobbyStats = (stats: {
      onlineCount: number;
      queueCount: number;
      activeRooms: number;
    }) => {
      setOnlineStats(stats);
    };

    const onQueueStatus = (payload: { status: 'searching' | 'idle' }) => {
      setSearchingQueue(payload.status === 'searching');
    };

    const onRoomEntered = (payload: {
      roomId: string;
      seat: PlayerSeat;
      state: GameStateSnapshot;
    }) => {
      setSearchingQueue(false);
      setRoomError(null);
      setMySeat(payload.seat);
      setGameState(payload.state);
      setRemoteAim(null);
      soundEngine.playTurnChime();
    };

    const onRoomState = (nextState: GameStateSnapshot) => {
      setGameState((prev) => ({
        ...nextState,
        // Preserve local user's chosen felt preference visually
        theme: prev ? prev.theme : nextState.theme,
      }));
    };

    const onRoomError = (payload: { message: string }) => {
      setRoomError(payload.message);
      setSearchingQueue(false);
    };

    const onAimUpdated = (payload: { seat: PlayerSeat; aim: AimState }) => {
      if (payload.seat !== mySeatRef.current) {
        setRemoteAim(payload.aim);
      }
    };

    const onCueBallUpdated = (payload: { x: number; y: number }) => {
      setGameState((prev) => {
        if (!prev) return prev;
        const balls = prev.balls.map((b) =>
          b.id === 0 ? { ...b, x: payload.x, y: payload.y, pocketed: false } : b
        );
        return { ...prev, balls };
      });
    };

    const onShotFired = (payload: {
      seat: PlayerSeat;
      shot: ShotParams;
      ballsBefore: BallState[];
    }) => {
      shotSeqRef.current += 1;
      setIncomingShot({
        seat: payload.seat,
        shot: payload.shot,
        ballsBefore: payload.ballsBefore,
        seq: shotSeqRef.current,
      });
    };

    const onTurnResolved = (payload: {
      state: GameStateSnapshot;
      resolution: ShotResolution;
    }) => {
      if (payload.resolution.winnerSeat !== null) {
        soundEngine.playVictory();
      } else if (payload.resolution.foul) {
        soundEngine.playFoul();
      } else if (payload.resolution.nextTurn === mySeatRef.current) {
        soundEngine.playTurnChime();
      }
      setGameState((prev) => ({
        ...payload.state,
        theme: prev ? prev.theme : payload.state.theme,
      }));
    };

    const onChatEmoted = (payload: ChatEmotePayload) => {
      setRecentEmote(payload);
    };

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('lobby:stats', onLobbyStats);
    socket.on('queue:status', onQueueStatus);
    socket.on('room:matched', onRoomEntered);
    socket.on('room:created', onRoomEntered);
    socket.on('room:joined', onRoomEntered);
    socket.on('room:state', onRoomState);
    socket.on('room:error', onRoomError);
    socket.on('aim:updated', onAimUpdated);
    socket.on('cueball:updated', onCueBallUpdated);
    socket.on('shot:fired', onShotFired);
    socket.on('turn:resolved', onTurnResolved);
    socket.on('chat:emoted', onChatEmoted);

    if (socket.connected) setSocketConnected(true);

    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('lobby:stats', onLobbyStats);
      socket.off('queue:status', onQueueStatus);
      socket.off('room:matched', onRoomEntered);
      socket.off('room:created', onRoomEntered);
      socket.off('room:joined', onRoomEntered);
      socket.off('room:state', onRoomState);
      socket.off('room:error', onRoomError);
      socket.off('aim:updated', onAimUpdated);
      socket.off('cueball:updated', onCueBallUpdated);
      socket.off('shot:fired', onShotFired);
      socket.off('turn:resolved', onTurnResolved);
      socket.off('chat:emoted', onChatEmoted);
    };
  }, []);

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      soundEngine.setMuted(next);
      return next;
    });
  }, []);

  const handleThemeChange = useCallback((nextTheme: TableTheme) => {
    setTheme(nextTheme);
    setGameState((prev) => (prev ? { ...prev, theme: nextTheme } : prev));
  }, []);

  const handleQuickMatch = useCallback(() => {
    setRoomError(null);
    getSocket().emit('queue:join', { name: playerName, theme });
  }, [playerName, theme]);

  const handleCancelQueue = useCallback(() => {
    getSocket().emit('queue:leave');
    setSearchingQueue(false);
  }, []);

  const handleCreateRoom = useCallback(() => {
    setRoomError(null);
    getSocket().emit('room:create', { name: playerName, theme });
  }, [playerName, theme]);

  const handleJoinRoom = useCallback(
    (roomCode: string) => {
      setRoomError(null);
      getSocket().emit('room:join', { roomId: roomCode, name: playerName });
    },
    [playerName]
  );

  const handleStartBotGame = useCallback(
    (difficulty: BotDifficulty, preferredTheme?: TableTheme) => {
      setRoomError(null);
      if (searchingQueue) {
        getSocket().emit('queue:leave');
        setSearchingQueue(false);
      }
      const activeTheme = preferredTheme ?? theme;
      if (preferredTheme) {
        setTheme(preferredTheme);
      }
      setBotDifficulty(difficulty);
      setMySeat(0);
      setGameState(createLocalMatchState('bot', playerName, activeTheme, difficulty));
      soundEngine.playTurnChime();
    },
    [playerName, searchingQueue, theme]
  );

  const handleStartLocalGame = useCallback(() => {
    setRoomError(null);
    if (searchingQueue) {
      getSocket().emit('queue:leave');
      setSearchingQueue(false);
    }
    setMySeat(null);
    setGameState(createLocalMatchState('local', playerName, theme));
    soundEngine.playTurnChime();
  }, [playerName, searchingQueue, theme]);

  const handleLeaveGame = useCallback(() => {
    if (gameState?.mode === 'online') {
      getSocket().emit('room:leave');
    }
    setGameState(null);
    setMySeat(null);
    setRemoteAim(null);
    setIncomingShot(null);
    setRecentEmote(null);
  }, [gameState?.mode]);

  const handleRestartLocal = useCallback(() => {
    if (!gameState || gameState.mode === 'online') return;
    setGameState(
      createLocalMatchState(gameState.mode, playerName, gameState.theme, botDifficulty)
    );
    soundEngine.playTurnChime();
  }, [botDifficulty, gameState, playerName]);

  // Online socket gameplay emitters
  const handleEmitAim = useCallback(
    (aim: AimState) => {
      if (!gameState?.roomId) return;
      getSocket().emit('aim:update', { roomId: gameState.roomId, aim });
    },
    [gameState?.roomId]
  );

  const handleEmitCueBallMove = useCallback(
    (x: number, y: number, confirm = false) => {
      if (!gameState?.roomId) return;
      getSocket().emit('cueball:move', { roomId: gameState.roomId, x, y, confirm });
    },
    [gameState?.roomId]
  );

  const handleEmitCallPocket = useCallback(
    (pocketId: number) => {
      if (!gameState?.roomId) return;
      getSocket().emit('pocket:call', { roomId: gameState.roomId, pocketId });
    },
    [gameState?.roomId]
  );

  const handleEmitFireShot = useCallback(
    (shot: ShotParams) => {
      if (!gameState?.roomId) return;
      getSocket().emit('shot:fire', { roomId: gameState.roomId, shot });
    },
    [gameState?.roomId]
  );

  const handleEmitEmote = useCallback(
    (message: string) => {
      if (!gameState?.roomId) return;
      getSocket().emit('chat:emote', { roomId: gameState.roomId, message });
    },
    [gameState?.roomId]
  );

  const handleEmitRematch = useCallback(() => {
    if (!gameState?.roomId) return;
    getSocket().emit('rematch:vote', { roomId: gameState.roomId });
  }, [gameState?.roomId]);

  if (!gameState) {
    return (
      <LobbyScreen
        playerName={playerName}
        onPlayerNameChange={setPlayerName}
        theme={theme}
        onThemeChange={handleThemeChange}
        onlineStats={onlineStats}
        socketConnected={socketConnected}
        searchingQueue={searchingQueue}
        roomError={roomError}
        initialRoomCode={initialRoomCode}
        muted={muted}
        onToggleMute={handleToggleMute}
        onQuickMatch={handleQuickMatch}
        onCancelQueue={handleCancelQueue}
        onCreateRoom={handleCreateRoom}
        onJoinRoom={handleJoinRoom}
        onStartBotGame={handleStartBotGame}
        onStartLocalGame={handleStartLocalGame}
      />
    );
  }

  return (
    <PoolArena
      gameState={gameState}
      mySeat={mySeat}
      remoteAim={remoteAim}
      incomingShot={incomingShot}
      recentEmote={recentEmote}
      muted={muted}
      onToggleMute={handleToggleMute}
      onThemeChange={handleThemeChange}
      onLeave={handleLeaveGame}
      onLocalStateUpdate={setGameState}
      onRestartLocal={handleRestartLocal}
      onEmitAim={handleEmitAim}
      onEmitCueBallMove={handleEmitCueBallMove}
      onEmitCallPocket={handleEmitCallPocket}
      onEmitFireShot={handleEmitFireShot}
      onEmitEmote={handleEmitEmote}
      onEmitRematch={handleEmitRematch}
    />
  );
}
