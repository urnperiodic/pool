import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Check,
  Coins,
  Copy,
  LogOut,
  MessageSquare,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { isPlayerOnEightBall } from '../../shared/types.ts';
import type {
  BallState,
  ChatEmotePayload,
  GameStateSnapshot,
  PlayerInfo,
  PlayerSeat,
  TableTheme,
} from '../../shared/types.ts';
import { TABLE_SKINS, formatMoney } from '../economy.ts';
import { BallIcon } from './BallIcon.tsx';

interface GameHudProps {
  state: GameStateSnapshot;
  mySeat: PlayerSeat | null;
  balance: number;
  ownedTableThemes: TableTheme[];
  muted: boolean;
  onToggleMute: () => void;
  onThemeChange: (theme: TableTheme) => void;
  onLeave: () => void;
  onSendEmote?: (message: string) => void;
  recentEmote?: ChatEmotePayload | null;
}

const QUICK_EMOTES = [
  'Good luck!',
  'Nice shot!',
  'Close one!',
  'Oops!',
  'Unlucky!',
  'Well played!',
  'Rematch?',
];

function PlayerTray({
  player,
  balls,
  isActive,
  isMe,
  align,
  timeFrac,
  timeLeftSec,
  emoteText,
}: {
  player: PlayerInfo;
  balls: BallState[];
  isActive: boolean;
  isMe: boolean;
  align: 'left' | 'right';
  timeFrac: number | null;
  timeLeftSec: number | null;
  emoteText: string | null;
}) {
  const onEight = isPlayerOnEightBall(balls, player.group);

  const trayBallIds =
    player.group === 'solids'
      ? [1, 2, 3, 4, 5, 6, 7]
      : player.group === 'stripes'
      ? [9, 10, 11, 12, 13, 14, 15]
      : [];

  const groupLabel = onEight
    ? 'Shoot 8-Ball'
    : player.group === 'solids'
    ? 'Solids 1–7'
    : player.group === 'stripes'
    ? 'Stripes 9–15'
    : 'Open table';

  const r = 21;
  const circ = 2 * Math.PI * r;
  const dashOffset = timeFrac !== null ? circ * (1 - timeFrac) : 0;
  const ringColor =
    timeFrac === null
      ? '#334155'
      : timeFrac > 0.35
      ? '#10B981'
      : timeFrac > 0.18
      ? '#F59E0B'
      : '#EF4444';

  const initials = player.name
    .split(/\s+/)
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  return (
    <div
      className={`relative flex items-center gap-3.5 min-w-0 px-3 py-1.5 rounded-xl transition-colors duration-200 ${
        align === 'right' ? 'flex-row-reverse text-right' : 'flex-row text-left'
      } ${
        isActive
          ? isMe
            ? 'bg-gradient-to-b from-emerald-400/[0.13] to-transparent ring-1 ring-emerald-400/55'
            : 'bg-gradient-to-b from-amber-400/[0.09] to-transparent ring-1 ring-amber-400/40'
          : 'opacity-75'
      }`}
    >
      {/* Avatar with shot clock ring */}
      <div className="relative w-12 h-12 shrink-0 flex items-center justify-center">
        <svg className="absolute inset-0 w-12 h-12 -rotate-90" viewBox="0 0 48 48">
          <circle
            cx="24"
            cy="24"
            r={r}
            fill="none"
            stroke="rgba(255, 255, 255, 0.1)"
            strokeWidth="3"
          />
          {isActive && timeFrac !== null && (
            <circle
              cx="24"
              cy="24"
              r={r}
              fill="none"
              stroke={ringColor}
              strokeWidth="3.2"
              strokeLinecap="round"
              strokeDasharray={circ}
              strokeDashoffset={dashOffset}
              className="transition-[stroke-dashoffset] duration-150 ease-linear"
            />
          )}
        </svg>
        <div
          className={`w-9 h-9 rounded-full flex items-center justify-center text-xs font-bold text-slate-950 shadow-md ${
            isActive ? 'ring-2 ring-amber-300/80' : 'opacity-80'
          }`}
          style={{ backgroundColor: player.avatarColor }}
        >
          {initials || 'P'}
        </div>
        {isActive && timeLeftSec !== null && timeLeftSec <= 10 && (
          <span className="absolute -bottom-1.5 px-1.5 rounded bg-[#070B11] text-[10px] font-mono font-bold text-amber-400 tabular-nums border border-amber-400/50">
            {timeLeftSec}s
          </span>
        )}
      </div>

      {/* Name, Group label & Recessed Velvet Ball Rack */}
      <div className={`flex flex-col min-w-0 gap-1.5 ${align === 'right' ? 'items-end' : 'items-start'}`}>
        <div className={`flex items-center gap-2 min-w-0 ${align === 'right' ? 'flex-row-reverse' : ''}`}>
          <span
            className={`text-sm font-bold truncate max-w-[140px] sm:max-w-[180px] ${
              isActive ? 'text-white' : 'text-slate-300'
            }`}
          >
            {player.name}
          </span>
          {isActive && (
            <span
              className={`text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded whitespace-nowrap shrink-0 ${
                isMe
                  ? 'bg-emerald-400/20 text-emerald-300 border border-emerald-400/35'
                  : 'bg-amber-400/15 text-amber-300 border border-amber-400/30'
              }`}
            >
              {isMe ? 'Your Turn' : 'Shooting'}
            </span>
          )}
          {isMe && !isActive && (
            <span className="text-[11px] font-semibold text-amber-400 whitespace-nowrap shrink-0">
              You
            </span>
          )}
          <span className="text-slate-600 text-xs" aria-hidden="true">
            ·
          </span>
          <span
            className={`text-xs whitespace-nowrap shrink-0 ${
              onEight ? 'text-amber-300 font-semibold' : 'text-slate-400'
            }`}
          >
            {groupLabel}
          </span>
        </div>

        {/* Recessed Ball Rack Trough */}
        <div
          className={`flex items-center gap-1 px-2 py-1 rounded-lg bg-[#060A0F] border border-white/[0.07] shadow-[inset_0_2px_6px_rgba(0,0,0,0.75)] ${
            align === 'right' ? 'flex-row-reverse' : ''
          }`}
        >
          {onEight ? (
            <div className="flex items-center gap-1.5 px-1">
              <BallIcon ballId={8} size={20} />
              <span className="text-[11px] font-semibold text-amber-300 whitespace-nowrap">
                Final 8-Ball
              </span>
            </div>
          ) : trayBallIds.length > 0 ? (
            trayBallIds.map((id) => {
              const b = balls.find((ball) => ball.id === id);
              return <BallIcon key={id} ballId={id} size={20} pocketed={Boolean(b?.pocketed)} />;
            })
          ) : (
            <div className="flex items-center gap-1 opacity-35">
              {Array.from({ length: 7 }).map((_, i) => (
                <div
                  key={i}
                  className="w-4 h-4 rounded-full border border-slate-600/80 bg-slate-900"
                />
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Animated Quick Chat Emote Bubble */}
      <AnimatePresence>
        {emoteText && (
          <motion.div
            initial={{ opacity: 0, y: 6, scale: 0.94 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.95 }}
            transition={{ duration: 0.18 }}
            className={`absolute top-16 z-30 px-3.5 py-1.5 rounded-xl bg-[#101824] border border-amber-400/60 text-xs font-semibold text-amber-100 shadow-xl whitespace-nowrap ${
              align === 'right' ? 'right-1' : 'left-1'
            }`}
          >
            {emoteText}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export const GameHud: React.FC<GameHudProps> = ({
  state,
  mySeat,
  balance,
  ownedTableThemes,
  muted,
  onToggleMute,
  onThemeChange,
  onLeave,
  onSendEmote,
  recentEmote,
}) => {
  const [now, setNow] = useState(() => Date.now());
  const [copied, setCopied] = useState(false);
  const [emoteMenuOpen, setEmoteMenuOpen] = useState(false);

  useEffect(() => {
    if (!state.turnDeadlineMs) return;
    const id = window.setInterval(() => setNow(Date.now()), 200);
    return () => window.clearInterval(id);
  }, [state.turnDeadlineMs]);

  const timeRemainingMs =
    state.turnDeadlineMs !== null ? Math.max(0, state.turnDeadlineMs - now) : null;
  const timeFrac =
    timeRemainingMs !== null
      ? Math.min(1, timeRemainingMs / (state.turnDurationSec * 1000))
      : null;
  const timeLeftSec = timeRemainingMs !== null ? Math.ceil(timeRemainingMs / 1000) : null;

  const copyRoomCode = () => {
    if (!state.roomId) return;
    navigator.clipboard?.writeText(state.roomId).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const activeEmote0 =
    recentEmote && recentEmote.seat === 0 && now - recentEmote.timestamp < 3600
      ? recentEmote.message
      : null;
  const activeEmote1 =
    recentEmote && recentEmote.seat === 1 && now - recentEmote.timestamp < 3600
      ? recentEmote.message
      : null;

  const isWaitingForOpponent =
    state.mode === 'online' && !state.players[1].connected && state.phase !== 'game_over';
  const activePlayer = state.players[state.currentTurn];
  const isMyTurn =
    !isWaitingForOpponent &&
    state.phase !== 'game_over' &&
    (state.mode === 'local'
      ? true
      : state.mode === 'bot'
      ? state.currentTurn === 0
      : mySeat === state.currentTurn);

  const turnStatusText = (() => {
    if (state.phase === 'game_over') return 'Match Complete';
    if (isWaitingForOpponent) return 'Waiting for Opponent';
    if (state.phase === 'shooting') {
      if (state.mode === 'local') return `${activePlayer.name} Shooting`;
      return isMyTurn ? 'Your Shot' : `${activePlayer.name}'s Shot`;
    }
    if (state.mode === 'local') {
      return state.phase === 'ball_in_hand'
        ? `${activePlayer.name}'s Turn · Ball in Hand`
        : `${activePlayer.name}'s Turn`;
    }
    if (isMyTurn) {
      if (state.phase === 'ball_in_hand') return 'Your Turn · Ball in Hand';
      if (state.isBreak) return 'Your Turn · Break';
      return 'Your Turn';
    }
    return `${activePlayer.name}'s Turn`;
  })();

  return (
    <header className="w-full max-w-[1260px] mx-auto px-4 pt-3 pb-2">
      {/* Broadcast Championship Scoreboard Bar */}
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_auto_1fr] items-center gap-3 bg-[#0D141E]/95 backdrop-blur-md border border-amber-200/15 rounded-2xl px-3.5 py-2.5 shadow-[0_12px_36px_rgba(0,0,0,0.48)]">
        {/* Seat 0 (Left Player) */}
        <PlayerTray
          player={state.players[0]}
          balls={state.balls}
          isActive={state.currentTurn === 0 && state.phase !== 'game_over'}
          isMe={mySeat === 0}
          align="left"
          timeFrac={state.currentTurn === 0 ? timeFrac : null}
          timeLeftSec={state.currentTurn === 0 ? timeLeftSec : null}
          emoteText={activeEmote0}
        />

        {/* Center Match Telemetry & Utility Controls */}
        <div className="flex flex-col items-center justify-center gap-1.5 px-3 lg:px-5 lg:border-x lg:border-white/[0.08]">
          <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-slate-400">
            {state.mode === 'online' && state.roomId ? (
              <button
                type="button"
                onClick={copyRoomCode}
                className="inline-flex items-center gap-1.5 font-mono font-semibold text-amber-400 hover:text-amber-300 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 rounded"
                title="Copy Room Code"
              >
                <span>Room {state.roomId}</span>
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            ) : state.mode === 'bot' ? (
              <span className="font-medium text-amber-200/80 whitespace-nowrap">
                {state.players[1].name}
              </span>
            ) : (
              <span className="font-medium text-amber-200/80 whitespace-nowrap">
                Pass &amp; Play · 2P
              </span>
            )}

            <span className="text-slate-700" aria-hidden="true">
              ·
            </span>

            {/* Live Bankroll & Active Match Pot */}
            <div className="inline-flex items-center gap-1.5 font-mono font-semibold tabular-nums whitespace-nowrap">
              <Coins className="w-3.5 h-3.5 text-amber-400" />
              <span className={balance < 0 ? 'text-red-400' : 'text-emerald-300'}>
                {formatMoney(balance)}
              </span>
              {(state.betAmount ?? 0) > 0 && (
                <span className="text-amber-300/90 text-[11px]">
                  (Pot {formatMoney((state.betAmount ?? 0) * 2)})
                </span>
              )}
            </div>

            <span className="text-slate-700" aria-hidden="true">
              ·
            </span>

            {/* Compact Owned Felt Swatches */}
            <div className="flex items-center gap-1.5" role="group" aria-label="Table felt color">
              {TABLE_SKINS.filter((t) => ownedTableThemes.includes(t.id)).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onThemeChange(t.id)}
                  title={t.name}
                  aria-label={t.name}
                  className={`w-4 h-4 rounded-full transition-transform ${
                    state.theme === t.id
                      ? 'ring-2 ring-amber-300 scale-110'
                      : 'opacity-65 hover:opacity-100'
                  }`}
                  style={{ backgroundColor: t.feltHex }}
                />
              ))}
            </div>

            <span className="text-slate-700" aria-hidden="true">
              ·
            </span>

            {/* Quick Emotes (Online Only) */}
            {state.mode === 'online' && onSendEmote && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setEmoteMenuOpen((v) => !v)}
                  className="p-1 text-slate-400 hover:text-amber-300 transition-colors rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                  title="Quick Chat"
                  aria-label="Open quick chat phrases"
                >
                  <MessageSquare className="w-4 h-4" />
                </button>
                {emoteMenuOpen && (
                  <div className="absolute left-1/2 -translate-x-1/2 top-8 z-40 w-40 py-1.5 rounded-xl bg-[#0D141E] border border-amber-200/20 shadow-2xl flex flex-col">
                    {QUICK_EMOTES.map((phrase) => (
                      <button
                        key={phrase}
                        type="button"
                        onClick={() => {
                          onSendEmote(phrase);
                          setEmoteMenuOpen(false);
                        }}
                        className="px-3 py-1.5 text-left text-xs font-medium text-slate-200 hover:bg-slate-800 hover:text-amber-300 transition-colors whitespace-nowrap"
                      >
                        {phrase}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Sound Mute Toggle */}
            <button
              type="button"
              onClick={onToggleMute}
              className="p-1 text-slate-400 hover:text-white transition-colors rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
              title={muted ? 'Unmute audio' : 'Mute audio'}
              aria-label={muted ? 'Unmute audio' : 'Mute audio'}
            >
              {muted ? <VolumeX className="w-4 h-4 text-slate-500" /> : <Volume2 className="w-4 h-4" />}
            </button>

            {/* Exit Match */}
            <button
              type="button"
              onClick={onLeave}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-slate-300 hover:text-white hover:bg-white/10 rounded-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Lobby</span>
            </button>
          </div>

          {/* Explicit Turn Status + Rule Banner */}
          <div className="flex flex-col items-center gap-0.5 max-w-md">
            <span
              className={`text-xs sm:text-[13px] font-extrabold uppercase tracking-[0.14em] whitespace-nowrap ${
                state.phase === 'game_over'
                  ? 'text-amber-300'
                  : isWaitingForOpponent
                  ? 'text-slate-400'
                  : state.mode === 'local'
                  ? 'text-emerald-300'
                  : isMyTurn
                  ? 'text-emerald-400'
                  : 'text-amber-300/90'
              }`}
            >
              {turnStatusText}
            </span>
            <p className="text-[11px] sm:text-xs font-medium text-slate-300 text-center max-w-md truncate">
              {state.lastBanner}
            </p>
          </div>
        </div>

        {/* Seat 1 (Right Player) */}
        <PlayerTray
          player={state.players[1]}
          balls={state.balls}
          isActive={state.currentTurn === 1 && state.phase !== 'game_over'}
          isMe={mySeat === 1}
          align="right"
          timeFrac={state.currentTurn === 1 ? timeFrac : null}
          timeLeftSec={state.currentTurn === 1 ? timeLeftSec : null}
          emoteText={activeEmote1}
        />
      </div>
    </header>
  );
};
