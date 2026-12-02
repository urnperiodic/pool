export type BallGroup = 'solids' | 'stripes' | null;
export type PlayerSeat = 0 | 1;
export type BotDifficulty = 'rookie' | 'pro' | 'master';
export type GameMode = 'online' | 'bot' | 'local';
export type TableTheme = 'blue' | 'green' | 'burgundy' | 'obsidian' | 'purple';
export type CueSkinId =
  | 'classic'
  | 'carbon'
  | 'royal_gold'
  | 'emerald_viper'
  | 'neon_cyber'
  | 'dragon_ivory';

export type TurnPhase = 'aiming' | 'shooting' | 'ball_in_hand' | 'game_over';

export interface BallState {
  id: number; // 0 = cue ball, 1-7 = solids, 8 = eight ball, 9-15 = stripes
  x: number;
  y: number;
  vx: number;
  vy: number;
  pocketed: boolean;
  pocketId: number | null;
  // Visual 3D orientation (unit sphere roll vector for realistic rolling animation)
  qx: number;
  qy: number;
  qz: number;
  qw: number;
}

export interface SpinVector {
  x: number; // -1 (left english) to +1 (right english)
  y: number; // -1 (backspin/draw) to +1 (topspin/follow)
}

export interface ShotParams {
  angle: number; // radians
  power: number; // 0.05 to 1.0
  spin: SpinVector;
  calledPocket: number | null;
}

export interface AimState {
  angle: number;
  power: number; // 0 to 1 (pullback indicator)
  spin: SpinVector;
  calledPocket: number | null;
}

export interface PlayerInfo {
  seat: PlayerSeat;
  id: string;
  name: string;
  avatarColor: string;
  group: BallGroup;
  isBot: boolean;
  difficulty?: BotDifficulty;
  cueSkin?: CueSkinId;
  connected: boolean;
}

export interface PocketDef {
  id: number;
  x: number;
  y: number;
  radius: number;
  label: string;
  isCorner: boolean;
}

export interface SoundEvent {
  type: 'cue' | 'ball' | 'rail' | 'pocket';
  intensity: number; // 0 to 1
  ballId?: number;
  pocketId?: number;
}

export interface ShotTelemetry {
  firstHitBallId: number | null;
  pocketedOrder: Array<{ ballId: number; pocketId: number }>;
  railHitAfterFirstContact: boolean;
  numberedBallsHitRail: number[];
}

export interface ShotResolution {
  foul: boolean;
  foulReason: string | null;
  winnerSeat: PlayerSeat | null;
  winReason: string | null;
  nextTurn: PlayerSeat;
  ballInHand: boolean;
  kitchenOnly: boolean;
  playerGroups: [BallGroup, BallGroup];
  isBreak: boolean;
  bannerMessage: string;
  turnContinued: boolean;
}

export interface GameStateSnapshot {
  roomId: string | null;
  mode: GameMode;
  theme: TableTheme;
  phase: TurnPhase;
  balls: BallState[];
  players: [PlayerInfo, PlayerInfo];
  currentTurn: PlayerSeat;
  isBreak: boolean;
  kitchenOnly: boolean;
  calledPocket: number | null;
  winnerSeat: PlayerSeat | null;
  winReason: string | null;
  lastBanner: string;
  turnDeadlineMs: number | null; // epoch timestamp for shot clock
  turnDurationSec: number;
  shotCount: number;
  rematchVotes: PlayerSeat[];
  betAmount?: number;
}

export interface ChatEmotePayload {
  seat: PlayerSeat;
  name: string;
  message: string;
  timestamp: number;
}

export interface PhysicsTickPayload {
  balls: BallState[];
  sounds: SoundEvent[];
  seq: number;
}

export const TICK_RATE_HZ = 60;
export const TICK_INTERVAL_MS = 1000 / TICK_RATE_HZ;

export interface AimPreview {
  startX: number;
  startY: number;
  endX: number; // ghost cue ball center at impact
  endY: number;
  hitBallId: number | null;
  hitBallX?: number;
  hitBallY?: number;
  targetDirX?: number;
  targetDirY?: number;
  targetEndX?: number;
  targetEndY?: number;
  targetPocketId?: number | null;
  cueDeflectX?: number;
  cueDeflectY?: number;
  cueDeflectEndX?: number;
  cueDeflectEndY?: number;
  cueDeflectStrength?: number;
  cueScratchRisk?: boolean;
  isLegalTarget: boolean;
  hitWall: boolean;
  wallReflectX?: number;
  wallReflectY?: number;
  wallReflectEndX?: number;
  wallReflectEndY?: number;
  hasSpinEffect?: boolean;
}

// Regulation 2:1 table playing field dimensions
export const TABLE_WIDTH = 1000;
export const TABLE_HEIGHT = 500;
export const BALL_RADIUS = 13.5;
export const HEAD_STRING_X = 250;
export const FOOT_SPOT_X = 740;
export const FOOT_SPOT_Y = 250;
export const TURN_DURATION_SEC = 35;

// Pocket geometry recessed cleanly INSIDE the cushion walls & rail corners
export const POCKETS: PocketDef[] = [
  { id: 0, x: -7, y: -7, radius: 26, label: 'Top Left', isCorner: true },
  { id: 1, x: TABLE_WIDTH / 2, y: -16, radius: 24, label: 'Top Side', isCorner: false },
  { id: 2, x: TABLE_WIDTH + 7, y: -7, radius: 26, label: 'Top Right', isCorner: true },
  { id: 3, x: -7, y: TABLE_HEIGHT + 7, radius: 26, label: 'Bottom Left', isCorner: true },
  { id: 4, x: TABLE_WIDTH / 2, y: TABLE_HEIGHT + 16, radius: 24, label: 'Bottom Side', isCorner: false },
  { id: 5, x: TABLE_WIDTH + 7, y: TABLE_HEIGHT + 7, radius: 26, label: 'Bottom Right', isCorner: true },
];

export const BALL_COLORS: Record<number, { base: string; stripe: boolean; name: string }> = {
  0: { base: '#F8FAFC', stripe: false, name: 'Cue Ball' },
  1: { base: '#F5B800', stripe: false, name: '1 Yellow' },
  2: { base: '#155DFC', stripe: false, name: '2 Blue' },
  3: { base: '#DC2626', stripe: false, name: '3 Red' },
  4: { base: '#6D28D9', stripe: false, name: '4 Purple' },
  5: { base: '#EA580C', stripe: false, name: '5 Orange' },
  6: { base: '#15803D', stripe: false, name: '6 Green' },
  7: { base: '#881337', stripe: false, name: '7 Maroon' },
  8: { base: '#111827', stripe: false, name: '8 Black' },
  9: { base: '#F5B800', stripe: true, name: '9 Yellow Stripe' },
  10: { base: '#155DFC', stripe: true, name: '10 Blue Stripe' },
  11: { base: '#DC2626', stripe: true, name: '11 Red Stripe' },
  12: { base: '#6D28D9', stripe: true, name: '12 Purple Stripe' },
  13: { base: '#EA580C', stripe: true, name: '13 Orange Stripe' },
  14: { base: '#15803D', stripe: true, name: '14 Green Stripe' },
  15: { base: '#881337', stripe: true, name: '15 Maroon Stripe' },
};

export function getBallGroup(ballId: number): BallGroup {
  if (ballId >= 1 && ballId <= 7) return 'solids';
  if (ballId >= 9 && ballId <= 15) return 'stripes';
  return null;
}

export function isPlayerOnEightBall(balls: BallState[], group: BallGroup): boolean {
  if (!group) return false;
  return balls.every((b) => {
    if (b.id === 0 || b.id === 8) return true;
    const g = getBallGroup(b.id);
    return g !== group || b.pocketed;
  });
}

export function getRemainingBallsForGroup(balls: BallState[], group: BallGroup): number[] {
  if (!group) return [];
  const list: number[] = [];
  for (const b of balls) {
    if (!b.pocketed && getBallGroup(b.id) === group) {
      list.push(b.id);
    }
  }
  return list.sort((a, b) => a - b);
}
