import { useCallback, useEffect, useRef, useState } from 'react';
import { TURN_DURATION_SEC } from './shared/types.ts';
import type {
  AimState,
  BallState,
  BotDifficulty,
  ChatEmotePayload,
  GameStateSnapshot,
  PhysicsTickPayload,
  PlayerSeat,
  ShotParams,
  ShotResolution,
  TableTheme,
} from './shared/types.ts';
import { createInitialBalls } from './shared/physics.ts';
import { multiplayerClient } from './client/multiplayer.ts';
import type { TransportMode } from './client/multiplayer.ts';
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

  // Unified online room-code status
  const [onlineReady, setOnlineReady] = useState(false);
  const [onlineBusy, setOnlineBusy] = useState(false);
  const [transportMode, setTransportMode] = useState<TransportMode>('detecting');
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

  // Direct zero-overhead 60Hz physics tick channel into PoolArena canvas ref
  const physicsTickListenerRef = useRef<((payload: PhysicsTickPayload) => void) | null>(null);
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

  // Wire unified 60Hz Socket.IO / PeerJS transport
  useEffect(() => {
    multiplayerClient.setHandlers({
      onStatusChange: ({ ready, transport, busy }) => {
        setOnlineReady(ready);
        setTransportMode(transport);
        setOnlineBusy(busy);
      },
      onRoomEntered: (payload) => {
        setRoomError(null);
        setMySeat(payload.seat);
        setGameState(payload.state);
        setRemoteAim(null);
        soundEngine.playTurnChime();
      },
      onRoomState: (nextState) => {
        setGameState((prev) => ({
          ...nextState,
          theme: prev ? prev.theme : nextState.theme,
        }));
      },
      onRoomError: (message) => {
        setRoomError(message);
      },
      onAimUpdated: (payload) => {
        if (payload.seat !== mySeatRef.current) {
          setRemoteAim(payload.aim);
        }
      },
      onCueBallUpdated: (payload) => {
        setGameState((prev) => {
          if (!prev) return prev;
          const balls = prev.balls.map((b) =>
            b.id === 0 ? { ...b, x: payload.x, y: payload.y, pocketed: false } : b
          );
          return { ...prev, balls };
        });
      },
      onShotFired: (payload) => {
        shotSeqRef.current += 1;
        setIncomingShot({
          seat: payload.seat,
          shot: payload.shot,
          ballsBefore: payload.ballsBefore,
          seq: shotSeqRef.current,
        });
      },
      onPhysicsTick: (payload) => {
        physicsTickListenerRef.current?.(payload);
      },
      onTurnResolved: (payload: { state: GameStateSnapshot; resolution: ShotResolution }) => {
        if (payload.resolution.winnerSeat !== null) {
          soundEngine.playVictory();
        } else if (payload.resolution.foul) {
          soundEngine.playFoul();
        } else if (payload.resolution.nextTurn === mySeatRef.current) {
          soundEngine.playTurnChime();
        }
        setRemoteAim(null);
        setGameState((prev) => ({
          ...payload.state,
          theme: prev ? prev.theme : payload.state.theme,
        }));
      },
      onChatEmoted: (payload) => {
        setRecentEmote(payload);
      },
    });

    multiplayerClient.init();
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

  const handleCreateRoom = useCallback(() => {
    setRoomError(null);
    multiplayerClient.createRoom(playerName, theme);
  }, [playerName, theme]);

  const handleJoinRoom = useCallback(
    (roomCode: string) => {
      setRoomError(null);
      multiplayerClient.joinRoom(roomCode, playerName);
    },
    [playerName]
  );

  const handleStartBotGame = useCallback(
    (difficulty: BotDifficulty, preferredTheme?: TableTheme) => {
      setRoomError(null);
      const activeTheme = preferredTheme ?? theme;
      if (preferredTheme) {
        setTheme(preferredTheme);
      }
      setBotDifficulty(difficulty);
      setMySeat(0);
      setGameState(createLocalMatchState('bot', playerName, activeTheme, difficulty));
      soundEngine.playTurnChime();
    },
    [playerName, theme]
  );

  const handleStartLocalGame = useCallback(() => {
    setRoomError(null);
    setMySeat(null);
    setGameState(createLocalMatchState('local', playerName, theme));
    soundEngine.playTurnChime();
  }, [playerName, theme]);

  const handleLeaveGame = useCallback(() => {
    if (gameState?.mode === 'online') {
      multiplayerClient.leaveRoom();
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

  const handleEmitAim = useCallback(
    (aim: AimState) => {
      if (!gameState?.roomId) return;
      multiplayerClient.sendAim(gameState.roomId, aim);
    },
    [gameState?.roomId]
  );

  const handleEmitCueBallMove = useCallback(
    (x: number, y: number, confirm = false) => {
      if (!gameState?.roomId) return;
      multiplayerClient.sendCueBallMove(gameState.roomId, x, y, confirm);
    },
    [gameState?.roomId]
  );

  const handleEmitCallPocket = useCallback(
    (pocketId: number) => {
      if (!gameState?.roomId) return;
      multiplayerClient.sendCallPocket(gameState.roomId, pocketId);
    },
    [gameState?.roomId]
  );

  const handleEmitFireShot = useCallback(
    (shot: ShotParams) => {
      if (!gameState?.roomId) return;
      multiplayerClient.sendFireShot(gameState.roomId, shot);
    },
    [gameState?.roomId]
  );

  const handleEmitEmote = useCallback(
    (message: string) => {
      if (!gameState?.roomId) return;
      multiplayerClient.sendEmote(gameState.roomId, message);
    },
    [gameState?.roomId]
  );

  const handleEmitRematch = useCallback(() => {
    if (!gameState?.roomId) return;
    multiplayerClient.sendRematch(gameState.roomId);
  }, [gameState?.roomId]);

  if (!gameState) {
    return (
      <LobbyScreen
        playerName={playerName}
        onPlayerNameChange={setPlayerName}
        theme={theme}
        onThemeChange={handleThemeChange}
        onlineReady={onlineReady}
        onlineBusy={onlineBusy}
        transportMode={transportMode}
        roomError={roomError}
        initialRoomCode={initialRoomCode}
        muted={muted}
        onToggleMute={handleToggleMute}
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
      physicsTickListenerRef={physicsTickListenerRef}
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
