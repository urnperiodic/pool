import React, { useState } from 'react';
import {
  ArrowRight,
  Check,
  Coins,
  KeyRound,
  Loader2,
  Lock,
  Play,
  Plus,
  Sparkles,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { BotDifficulty, CueSkinId, TableTheme } from '../../shared/types.ts';
import type { TransportMode } from '../multiplayer.ts';
import {
  BET_STAKES,
  CUE_SKINS,
  TABLE_SKINS,
  formatMoney,
} from '../economy.ts';
import type { CueSkinDef } from '../economy.ts';
import { BallIcon } from './BallIcon.tsx';

interface LobbyScreenProps {
  playerName: string;
  onPlayerNameChange: (name: string) => void;
  theme: TableTheme;
  onThemeChange: (theme: TableTheme) => void;
  balance: number;
  betAmount: number;
  onBetAmountChange: (amount: number) => void;
  ownedCueSkins: CueSkinId[];
  equippedCueSkin: CueSkinId;
  ownedTableThemes: TableTheme[];
  onBuyCueSkin: (skinId: CueSkinId) => void;
  onEquipCueSkin: (skinId: CueSkinId) => void;
  onBuyTableTheme: (themeId: TableTheme) => void;
  onlineReady: boolean;
  onlineBusy: boolean;
  transportMode: TransportMode;
  roomError: string | null;
  initialRoomCode: string;
  muted: boolean;
  onToggleMute: () => void;
  onCreateRoom: () => void;
  onJoinRoom: (roomCode: string) => void;
  onStartBotGame: (difficulty: BotDifficulty, preferredTheme?: TableTheme) => void;
  onStartLocalGame: () => void;
}

const BASE_URL = import.meta.env.BASE_URL || '/';
const HERO_IMAGE = `${BASE_URL}src/assets/images/hero_billiards_lounge_1796136564536.jpg`;

const BOT_VENUES: Array<{
  id: BotDifficulty;
  title: string;
  venue: string;
  feltLabel: string;
  recommendedTheme: TableTheme;
  summary: string;
  image: string;
  fallbackGradient: string;
}> = [
  {
    id: 'rookie',
    title: 'Rookie Bot',
    venue: 'London Pub',
    feltLabel: 'Emerald Cloth',
    recommendedTheme: 'green',
    summary: 'Relaxed pub pacing with forgiving aim scatter for casual warm-up games.',
    image: `${BASE_URL}src/assets/images/venue_london_pub_1796136565654.jpg`,
    fallbackGradient: 'from-emerald-950 via-[#0E281C] to-slate-950',
  },
  {
    id: 'pro',
    title: 'Pro Bot',
    venue: 'Sydney Arena',
    feltLabel: 'Tournament Blue',
    recommendedTheme: 'blue',
    summary: 'Sharp cut angles, scratch avoidance, and consistent multi-ball runs.',
    image: `${BASE_URL}src/assets/images/venue_sydney_arena_1796136568366.jpg`,
    fallbackGradient: 'from-sky-950 via-[#0D243C] to-slate-950',
  },
  {
    id: 'master',
    title: 'Master Bot',
    venue: 'Tokyo Championship',
    feltLabel: 'Royal Burgundy',
    recommendedTheme: 'burgundy',
    summary: 'Pinpoint ghost-ball targeting, bank escapes, and ruthless 8-ball finishes.',
    image: `${BASE_URL}src/assets/images/venue_tokyo_championship_1796136565896.jpg`,
    fallbackGradient: 'from-rose-950 via-[#320D18] to-slate-950',
  },
];

function CueSkinPreview({ skin }: { skin: CueSkinDef }) {
  return (
    <div className="w-full h-10 rounded-lg bg-[#060A0F] border border-white/[0.08] px-3 flex items-center justify-center overflow-hidden shadow-inner">
      <div className="w-full h-2.5 flex items-center rounded-full overflow-hidden shadow-[0_2px_6px_rgba(0,0,0,0.6)]">
        {/* Butt bumper */}
        <div className="w-2 h-full shrink-0" style={{ backgroundColor: skin.bumperColor }} />
        {/* Butt + Wrap */}
        <div
          className="w-[34%] h-full relative flex items-center justify-between px-1"
          style={{
            background: `linear-gradient(to bottom, ${skin.buttTop}, ${skin.buttMid}, ${skin.buttBottom})`,
          }}
        >
          <div className="w-1 h-full" style={{ backgroundColor: skin.ringColor }} />
          <div className="w-1.5 h-1.5 rotate-45" style={{ backgroundColor: skin.inlayColor }} />
          <div className="w-1.5 h-1.5 rotate-45" style={{ backgroundColor: skin.inlayColor }} />
          <div className="w-1 h-full" style={{ backgroundColor: skin.ringColor }} />
        </div>
        {/* Joint collar */}
        <div
          className="w-2 h-full shrink-0"
          style={{
            background: `linear-gradient(to bottom, ${skin.collarTop}, ${skin.collarMid}, ${skin.collarBottom})`,
          }}
        />
        {/* Tapered shaft */}
        <div
          className="flex-1 h-[78%]"
          style={{
            background: `linear-gradient(to bottom, ${skin.shaftTop}, ${skin.shaftMid}, ${skin.shaftBottom})`,
          }}
        />
        {/* Ferrule */}
        <div className="w-2.5 h-[72%] shrink-0" style={{ backgroundColor: skin.ferruleColor }} />
        {/* Leather tip */}
        <div className="w-1.5 h-[72%] rounded-r-full shrink-0" style={{ backgroundColor: skin.tipColor }} />
      </div>
    </div>
  );
}

export const LobbyScreen: React.FC<LobbyScreenProps> = ({
  playerName,
  onPlayerNameChange,
  theme,
  onThemeChange,
  balance,
  betAmount,
  onBetAmountChange,
  ownedCueSkins,
  equippedCueSkin,
  ownedTableThemes,
  onBuyCueSkin,
  onEquipCueSkin,
  onBuyTableTheme,
  onlineReady,
  onlineBusy,
  transportMode,
  roomError,
  initialRoomCode,
  muted,
  onToggleMute,
  onCreateRoom,
  onJoinRoom,
  onStartBotGame,
  onStartLocalGame,
}) => {
  const [joinCode, setJoinCode] = useState(initialRoomCode);
  const [selectedBot, setSelectedBot] = useState<BotDifficulty>('pro');

  const handleJoinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!joinCode.trim() || onlineBusy) return;
    onJoinRoom(joinCode.trim().toUpperCase());
  };

  const statusText =
    transportMode === 'detecting'
      ? 'Connecting online...'
      : onlineReady
      ? '1v1 Room Codes Ready · 60Hz Live Sync'
      : 'Reconnecting...';

  return (
    <div className="min-h-full flex flex-col lobby-hall-bg text-slate-100">
      {/* Top Bar: strict 3-zone contract */}
      <header className="w-full border-b border-amber-200/10 bg-[#080C12]/90 backdrop-blur-md sticky top-0 z-30">
        <div className="max-w-[1180px] mx-auto px-6 py-4 flex items-center justify-between gap-6">
          <a
            href="#top"
            className="text-lg font-bold tracking-tight text-white font-display whitespace-nowrap shrink-0 flex items-center gap-2.5"
          >
            <BallIcon ballId={8} size={26} />
            <span>8 Ball Pool Arena</span>
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-400">
            <a href="#multiplayer" className="hover:text-amber-200 transition-colors whitespace-nowrap shrink-0">
              1v1 Rooms
            </a>
            <a href="#venues" className="hover:text-amber-200 transition-colors whitespace-nowrap shrink-0">
              Bot Venues
            </a>
            <a href="#skins-shop" className="hover:text-amber-200 transition-colors whitespace-nowrap shrink-0">
              Skins Shop
            </a>
            <a href="#rules-guide" className="hover:text-amber-200 transition-colors whitespace-nowrap shrink-0">
              Rules
            </a>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <a
              href="#skins-shop"
              className="px-3 py-1.5 rounded-lg bg-[#0F1724] border border-amber-300/25 inline-flex items-center gap-1.5 text-xs font-mono font-bold tabular-nums hover:border-amber-300/50 transition-colors whitespace-nowrap"
              title="Your bankroll (debt limit -$1,000 resets to $0)"
            >
              <Coins className="w-3.5 h-3.5 text-amber-400" />
              <span className={balance < 0 ? 'text-red-400' : 'text-emerald-300'}>
                {formatMoney(balance)}
              </span>
            </a>

            <button
              type="button"
              onClick={() => onStartBotGame(selectedBot)}
              className="px-4 py-2 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
            >
              Quick Practice
            </button>
          </div>
        </div>
      </header>

      <main id="top" className="flex-1 w-full max-w-[1180px] mx-auto px-6 py-8 sm:py-10 flex flex-col gap-12">
        {/* Cinematic Billiards Hall Hero Showcase — 1v1 Room Code System + Match Betting */}
        <section
          id="multiplayer"
          className="relative rounded-2xl overflow-hidden border border-amber-200/15 bg-gradient-to-br from-[#0F243B] via-[#0B1420] to-[#070B11] shadow-[0_24px_64px_rgba(0,0,0,0.6)]"
        >
          <img
            src={HERO_IMAGE}
            alt="Tournament blue 8-ball pool table under warm brass overhead lamp"
            referrerPolicy="no-referrer"
            className="absolute inset-0 w-full h-full object-cover object-center opacity-70"
          />
          <div className="absolute inset-0 bg-gradient-to-r from-[#060A10]/96 via-[#060A10]/85 to-[#060A10]/32" />
          <div className="absolute inset-0 bg-gradient-to-t from-[#060A10]/92 via-transparent to-[#060A10]/35" />

          <div className="relative z-10 p-6 sm:p-10 lg:p-12 grid grid-cols-1 lg:grid-cols-[1.1fr_0.9fr] gap-8 lg:gap-10 items-end">
            {/* Left Column: Headline & Create Room Action */}
            <div className="flex flex-col gap-5">
              <div className="flex flex-wrap items-center gap-2 text-xs text-amber-200/80">
                <span className={onlineReady ? 'text-emerald-400 font-medium' : 'text-amber-300'}>
                  {statusText}
                </span>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={onToggleMute}
                  className="inline-flex items-center gap-1 text-slate-300 hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 rounded"
                >
                  {muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                  <span>{muted ? 'Audio muted' : 'Audio on'}</span>
                </button>
              </div>

              <h1 className="text-3xl sm:text-5xl font-bold tracking-tight text-white leading-[1.08] max-w-xl">
                Private 1v1 8 Ball Pool with live stakes
              </h1>

              <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-lg">
                Wager your bankroll in 60Hz 1v1 rooms or against tour bots, unlock custom cue sticks and tournament felts, and climb the stakes.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  disabled={!onlineReady || onlineBusy}
                  onClick={onCreateRoom}
                  className="px-6 py-3 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-55 text-slate-950 font-bold text-sm inline-flex items-center gap-2 shadow-[0_8px_24px_rgba(245,158,11,0.28)] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
                >
                  {onlineBusy ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Plus className="w-4 h-4" />
                  )}
                  <span>
                    {onlineBusy
                      ? 'Connecting...'
                      : betAmount > 0
                      ? `Create 1v1 Room (${formatMoney(betAmount)})`
                      : 'Create Free 1v1 Room'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={onStartLocalGame}
                  className="px-5 py-3 rounded-xl bg-[#101824]/90 hover:bg-[#192536] border border-amber-200/20 text-white font-semibold text-sm inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                >
                  <Users className="w-4 h-4 text-sky-400" />
                  <span>Local 2P Pass &amp; Play</span>
                </button>
              </div>
            </div>

            {/* Right Column: Profile, Bet Stake Selector & Join Room Code */}
            <div className="bg-[#090E15]/92 backdrop-blur-md border border-white/12 rounded-xl p-5 flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="player-name" className="text-xs font-medium text-slate-300">
                  Your Display Name
                </label>
                <input
                  id="player-name"
                  type="text"
                  maxLength={18}
                  value={playerName}
                  onChange={(e) => onPlayerNameChange(e.target.value)}
                  placeholder="Enter nickname"
                  className="w-full px-3.5 py-2 text-sm bg-[#060A0F] border border-slate-700/80 rounded-lg text-white placeholder-slate-500 focus:outline-none focus:border-amber-400 transition-colors"
                />
              </div>

              {/* Match Bet Stake Selector */}
              <div className="border-t border-white/10 pt-3.5 flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-slate-300 inline-flex items-center gap-1.5">
                    <Coins className="w-3.5 h-3.5 text-amber-400" />
                    <span>Match Bet</span>
                  </span>
                  <span className="text-[11px] font-mono text-amber-300 tabular-nums">
                    {betAmount > 0 ? `Win +${formatMoney(betAmount)}` : 'Friendly ($0)'}
                  </span>
                </div>
                <div className="grid grid-cols-6 gap-1.5">
                  {BET_STAKES.map((stake) => {
                    const active = betAmount === stake;
                    return (
                      <button
                        key={stake}
                        type="button"
                        onClick={() => onBetAmountChange(stake)}
                        className={`py-1.5 px-1 rounded-lg text-[11px] font-mono font-bold transition-colors tabular-nums ${
                          active
                            ? 'bg-amber-400 text-slate-950'
                            : 'bg-[#060A0F] text-slate-300 border border-slate-700/70 hover:border-amber-300/45'
                        }`}
                      >
                        {stake === 0 ? 'Free' : `$${stake}`}
                      </button>
                    );
                  })}
                </div>
                <p className="text-[11px] text-slate-400">
                  Debt allowed down to <span className="font-mono text-red-400">-$1,000</span> before your balance resets to <span className="font-mono text-slate-200">$0</span>.
                </p>
              </div>

              <div className="border-t border-white/10 pt-3.5 flex flex-col gap-2">
                <label
                  htmlFor="join-room-code"
                  className="text-xs font-medium text-slate-300 flex items-center gap-1.5"
                >
                  <KeyRound className="w-3.5 h-3.5 text-amber-400" />
                  <span>Join with Room Code</span>
                </label>
                <form onSubmit={handleJoinSubmit} className="flex items-center gap-2">
                  <input
                    id="join-room-code"
                    type="text"
                    maxLength={8}
                    value={joinCode}
                    onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                    placeholder="Enter 6-letter code"
                    className="flex-1 min-w-0 px-3.5 py-2 text-sm font-mono uppercase tracking-[0.16em] bg-[#060A0F] border border-slate-700/80 rounded-lg text-white placeholder-slate-500 focus:outline-none focus:border-amber-400 transition-colors"
                  />
                  <button
                    type="submit"
                    disabled={!onlineReady || onlineBusy || joinCode.trim().length < 4}
                    className="px-5 py-2 text-xs font-bold text-white bg-sky-600 hover:bg-sky-500 disabled:opacity-45 rounded-lg inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                  >
                    {onlineBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                    <span>Join</span>
                  </button>
                </form>
                {roomError && (
                  <p className="text-xs font-medium text-red-400" role="alert">
                    {roomError}
                  </p>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* Single Player City Tour Bot Venues */}
        <section id="venues" className="flex flex-col gap-5">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-2xl font-bold text-white tracking-tight">
                Single Player City Tour
              </h2>
              <p className="text-sm text-slate-400 mt-1">
                Challenge physics-verified AI bots using your selected match bet ({betAmount > 0 ? `Pot ${formatMoney(betAmount * 2)}` : 'Free Play'}).
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {BOT_VENUES.map((v) => {
              const isSelected = selectedBot === v.id;
              return (
                <div
                  key={v.id}
                  onClick={() => setSelectedBot(v.id)}
                  className={`group relative rounded-2xl overflow-hidden border transition-all duration-200 flex flex-col bg-[#0D141E] cursor-pointer ${
                    isSelected
                      ? 'border-amber-400/75 shadow-[0_14px_36px_rgba(0,0,0,0.55)]'
                      : 'border-white/10 hover:border-amber-200/35'
                  }`}
                >
                  <div className={`relative aspect-[4/3] w-full overflow-hidden bg-gradient-to-br ${v.fallbackGradient}`}>
                    <img
                      src={v.image}
                      alt={`${v.venue} billiards hall with ${v.feltLabel}`}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-[#0D141E] via-[#0D141E]/25 to-transparent" />
                  </div>

                  <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                    <div className="flex flex-col gap-1.5">
                      <div className="flex items-center gap-2 text-xs text-amber-300/90 font-medium">
                        <span>{v.title}</span>
                        <span aria-hidden="true">·</span>
                        <span className="text-slate-400">{v.feltLabel}</span>
                      </div>
                      <h3 className="text-lg font-bold text-white">{v.venue}</h3>
                      <p className="text-xs text-slate-400 leading-relaxed">{v.summary}</p>
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedBot(v.id);
                        onStartBotGame(v.id, v.recommendedTheme);
                      }}
                      className={`w-full py-2.5 px-4 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                        isSelected
                          ? 'bg-amber-400 hover:bg-amber-300 text-slate-950'
                          : 'bg-slate-800/90 hover:bg-amber-400 hover:text-slate-950 text-white'
                      }`}
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>
                        {betAmount > 0
                          ? `Play ${v.venue} · Bet ${formatMoney(betAmount)}`
                          : `Play ${v.venue}`}
                      </span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Cue Stick & Table Cloth Skins Shop */}
        <section id="skins-shop" className="flex flex-col gap-6 pt-8 border-t border-white/10">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 className="text-2xl font-bold text-white tracking-tight flex items-center gap-2">
                <Sparkles className="w-5 h-5 text-amber-400" />
                <span>Cue &amp; Table Skins Shop</span>
              </h2>
              <p className="text-sm text-slate-400 mt-1">
                Win bets to unlock pro cue sticks and premium tournament table cloths. Opponents see your cue live online.
              </p>
            </div>
            <div className="px-3.5 py-2 rounded-xl bg-[#0D141E] border border-amber-300/25 inline-flex items-center gap-2 text-xs font-mono font-bold tabular-nums">
              <Coins className="w-4 h-4 text-amber-400" />
              <span className="text-slate-400 font-sans font-medium">Bankroll:</span>
              <span className={balance < 0 ? 'text-red-400' : 'text-emerald-300'}>
                {formatMoney(balance)}
              </span>
            </div>
          </div>

          {/* Cue Stick Skins Grid */}
          <div className="flex flex-col gap-3">
            <h3 className="text-sm font-bold text-amber-200/90 uppercase tracking-wider">
              Cue Stick Skins
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {CUE_SKINS.map((skin) => {
                const owned = ownedCueSkins.includes(skin.id);
                const equipped = equippedCueSkin === skin.id;
                const canAfford = balance >= skin.price;

                return (
                  <div
                    key={skin.id}
                    className={`rounded-xl p-4 bg-[#0D141E] border flex flex-col justify-between gap-3 transition-colors ${
                      equipped
                        ? 'border-emerald-400/65 shadow-[0_10px_28px_rgba(16,185,129,0.12)]'
                        : 'border-white/10 hover:border-amber-200/30'
                    }`}
                  >
                    <div className="flex flex-col gap-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-bold text-white">{skin.name}</span>
                        <span className="text-xs font-mono font-semibold text-amber-300 tabular-nums">
                          {skin.price === 0 ? 'Free' : formatMoney(skin.price)}
                        </span>
                      </div>
                      <CueSkinPreview skin={skin} />
                      <p className="text-xs text-slate-400 leading-relaxed">{skin.tagline}</p>
                    </div>

                    {equipped ? (
                      <button
                        type="button"
                        disabled
                        className="w-full py-2 px-3 rounded-lg bg-emerald-500/15 border border-emerald-400/40 text-emerald-300 text-xs font-bold inline-flex items-center justify-center gap-1.5"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Equipped</span>
                      </button>
                    ) : owned ? (
                      <button
                        type="button"
                        onClick={() => onEquipCueSkin(skin.id)}
                        className="w-full py-2 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold transition-colors"
                      >
                        Equip Cue
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={!canAfford}
                        onClick={() => onBuyCueSkin(skin.id)}
                        className="w-full py-2 px-3 rounded-lg bg-amber-400 hover:bg-amber-300 disabled:bg-slate-800/80 disabled:text-slate-500 text-slate-950 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
                      >
                        {!canAfford && <Lock className="w-3.5 h-3.5" />}
                        <span>
                          {canAfford
                            ? `Unlock for ${formatMoney(skin.price)}`
                            : `Need ${formatMoney(skin.price)}`}
                        </span>
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Table Cloth Skins Grid */}
          <div id="table-cloth" className="flex flex-col gap-3 pt-2">
            <h3 className="text-sm font-bold text-amber-200/90 uppercase tracking-wider">
              Table Cloth Skins
            </h3>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
              {TABLE_SKINS.map((item) => {
                const owned = ownedTableThemes.includes(item.id);
                const selected = theme === item.id;
                const canAfford = balance >= item.price;

                return (
                  <div
                    key={item.id}
                    className={`flex flex-col justify-between gap-2.5 p-3 rounded-xl border transition-colors ${
                      selected
                        ? 'border-emerald-400/70 bg-[#131D2B]'
                        : 'border-white/10 bg-[#0D141E] hover:border-white/25'
                    }`}
                  >
                    <div className="flex flex-col gap-2">
                      <div
                        className="w-full h-14 rounded-lg border-4 shadow-inner relative overflow-hidden"
                        style={{
                          backgroundColor: item.feltHex,
                          borderColor: item.railHex,
                        }}
                      >
                        <div className="absolute inset-y-0 left-1/4 w-px bg-white/30" />
                        <div className="absolute right-2.5 top-1/2 -translate-y-1/2 w-2 h-2 rounded-full bg-white/35" />
                      </div>
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-semibold text-slate-100 truncate">
                          {item.name}
                        </span>
                        {!owned && (
                          <span className="text-[11px] font-mono text-amber-300 tabular-nums shrink-0">
                            {formatMoney(item.price)}
                          </span>
                        )}
                      </div>
                    </div>

                    {selected ? (
                      <button
                        type="button"
                        disabled
                        className="w-full py-1.5 px-2 rounded-lg bg-emerald-500/15 border border-emerald-400/40 text-emerald-300 text-[11px] font-bold inline-flex items-center justify-center gap-1"
                      >
                        <Check className="w-3 h-3" />
                        <span>Active</span>
                      </button>
                    ) : owned ? (
                      <button
                        type="button"
                        onClick={() => onThemeChange(item.id)}
                        className="w-full py-1.5 px-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-[11px] font-semibold transition-colors"
                      >
                        Select
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={!canAfford}
                        onClick={() => onBuyTableTheme(item.id)}
                        className="w-full py-1.5 px-2 rounded-lg bg-amber-400 hover:bg-amber-300 disabled:bg-slate-800/80 disabled:text-slate-500 text-slate-950 text-[11px] font-bold inline-flex items-center justify-center gap-1 transition-colors"
                      >
                        {!canAfford && <Lock className="w-3 h-3" />}
                        <span>Buy {formatMoney(item.price)}</span>
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Official Controls & Rules Guide */}
        <section id="rules-guide" className="flex flex-col gap-4 pt-8 border-t border-white/10">
          <div>
            <h2 className="text-base font-bold text-white">Controls &amp; Official 8-Ball Rules</h2>
            <p className="text-xs text-slate-400 mt-1">
              Everything you need to clear the rack cleanly.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 text-xs text-slate-400 leading-relaxed">
            <p>
              <strong className="text-slate-200 font-semibold">Aim &amp; Fine Tune:</strong> Drag anywhere on the felt to rotate the cue. Hold <span className="font-mono text-amber-200/90">Shift</span> or press <span className="font-mono text-amber-200/90">← / →</span> for micro-precision.
            </p>
            <p>
              <strong className="text-slate-200 font-semibold">Power &amp; Spin:</strong> Pull down the left Cue Power bar (or hold <span className="font-mono text-amber-200/90">Space</span>) and release to shoot. Drag the red dot on the Spin ball for follow, draw, or English.
            </p>
            <p>
              <strong className="text-slate-200 font-semibold">Solids vs Stripes:</strong> The table remains open after the break. Your first legally pocketed object ball claims Solids (1–7) or Stripes (9–15).
            </p>
            <p>
              <strong className="text-slate-200 font-semibold">Stakes &amp; Debt Limit:</strong> Pick a match bet before starting. You can bet into debt down to <span className="font-mono text-red-400">-$1,000</span>—reaching -$1,000 automatically resets your money to $0.
            </p>
          </div>
        </section>
      </main>
    </div>
  );
};
