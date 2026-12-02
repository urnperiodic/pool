import type { CueSkinId, TableTheme } from '../shared/types.ts';

export const STARTING_BALANCE = 1000;
export const DEBT_RESET_FLOOR = -1000;
export const BET_STAKES = [0, 50, 100, 250, 500, 1000] as const;

export interface CueSkinDef {
  id: CueSkinId;
  name: string;
  price: number;
  tagline: string;
  tipColor: string;
  ferruleColor: string;
  shaftTop: string;
  shaftMid: string;
  shaftBottom: string;
  collarTop: string;
  collarMid: string;
  collarBottom: string;
  buttTop: string;
  buttMid: string;
  buttBottom: string;
  inlayColor: string;
  ringColor: string;
  wrapColor: string;
  bumperColor: string;
}

export interface TableSkinDef {
  id: TableTheme;
  name: string;
  price: number;
  feltHex: string;
  railHex: string;
  accentHex: string;
}

export const CUE_SKINS: CueSkinDef[] = [
  {
    id: 'classic',
    name: 'Classic Maple',
    price: 0,
    tagline: 'Hand-turned maple shaft with brass collar and pearl inlays.',
    tipColor: '#2563EB',
    ferruleColor: '#F8FAFC',
    shaftTop: '#F5DEB3',
    shaftMid: '#FFF5DC',
    shaftBottom: '#BC8F55',
    collarTop: '#9A6F22',
    collarMid: '#FDE68A',
    collarBottom: '#785116',
    buttTop: '#2C1A13',
    buttMid: '#623724',
    buttBottom: '#0C0705',
    inlayColor: 'rgba(255, 248, 231, 0.85)',
    ringColor: '#F59E0B',
    wrapColor: 'rgba(12, 18, 28, 0.78)',
    bumperColor: '#1E293B',
  },
  {
    id: 'carbon',
    name: 'Carbon Stealth',
    price: 300,
    tagline: 'Low-deflection matte carbon shaft with crimson racing rings.',
    tipColor: '#DC2626',
    ferruleColor: '#E2E8F0',
    shaftTop: '#334155',
    shaftMid: '#475569',
    shaftBottom: '#0F172A',
    collarTop: '#64748B',
    collarMid: '#F1F5F9',
    collarBottom: '#334155',
    buttTop: '#0F172A',
    buttMid: '#1E293B',
    buttBottom: '#020617',
    inlayColor: '#EF4444',
    ringColor: '#EF4444',
    wrapColor: 'rgba(2, 6, 23, 0.9)',
    bumperColor: '#991B1B',
  },
  {
    id: 'royal_gold',
    name: 'Royal Sovereign',
    price: 650,
    tagline: '24k brushed gold hardware over deep lacquered obsidian.',
    tipColor: '#0284C7',
    ferruleColor: '#FEF3C7',
    shaftTop: '#FDE68A',
    shaftMid: '#FFFBEB',
    shaftBottom: '#B45309',
    collarTop: '#B45309',
    collarMid: '#FEF08A',
    collarBottom: '#78350F',
    buttTop: '#1C1917',
    buttMid: '#44403C',
    buttBottom: '#0C0A09',
    inlayColor: '#FBBF24',
    ringColor: '#FACC15',
    wrapColor: 'rgba(20, 14, 6, 0.85)',
    bumperColor: '#CA8A04',
  },
  {
    id: 'emerald_viper',
    name: 'Emerald Viper',
    price: 900,
    tagline: 'Dark jade tournament forearm with brushed silver collars.',
    tipColor: '#10B981',
    ferruleColor: '#ECFDF5',
    shaftTop: '#D1FAE5',
    shaftMid: '#F0FDF4',
    shaftBottom: '#6EE7B7',
    collarTop: '#64748B',
    collarMid: '#F8FAFC',
    collarBottom: '#475569',
    buttTop: '#064E3B',
    buttMid: '#059669',
    buttBottom: '#022C22',
    inlayColor: '#34D399',
    ringColor: '#10B981',
    wrapColor: 'rgba(2, 44, 34, 0.88)',
    bumperColor: '#047857',
  },
  {
    id: 'neon_cyber',
    name: 'Cyber Pulse',
    price: 1500,
    tagline: 'Titanium alloy shaft accented with electric cyan plasma bands.',
    tipColor: '#06B6D4',
    ferruleColor: '#CFFAFE',
    shaftTop: '#38BDF8',
    shaftMid: '#E0F2FE',
    shaftBottom: '#0369A1',
    collarTop: '#0891B2',
    collarMid: '#67E8F9',
    collarBottom: '#164E63',
    buttTop: '#1E1B4B',
    buttMid: '#4338CA',
    buttBottom: '#0F172A',
    inlayColor: '#22D3EE',
    ringColor: '#38BDF8',
    wrapColor: 'rgba(15, 23, 42, 0.9)',
    bumperColor: '#06B6D4',
  },
  {
    id: 'dragon_ivory',
    name: 'Crimson Ivory',
    price: 2500,
    tagline: 'Collector pearl-white shaft paired with imperial crimson lacquer.',
    tipColor: '#F59E0B',
    ferruleColor: '#FFFBEB',
    shaftTop: '#FFFFFF',
    shaftMid: '#FFF7ED',
    shaftBottom: '#CBD5E1',
    collarTop: '#B45309',
    collarMid: '#FDE68A',
    collarBottom: '#78350F',
    buttTop: '#7F1D1D',
    buttMid: '#DC2626',
    buttBottom: '#450A0A',
    inlayColor: '#FDE047',
    ringColor: '#F59E0B',
    wrapColor: 'rgba(69, 10, 10, 0.82)',
    bumperColor: '#F59E0B',
  },
];

export const TABLE_SKINS: TableSkinDef[] = [
  {
    id: 'blue',
    name: 'Tournament Blue',
    price: 0,
    feltHex: '#1565A8',
    railHex: '#5C311C',
    accentHex: '#CFA14B',
  },
  {
    id: 'green',
    name: 'Championship Green',
    price: 0,
    feltHex: '#10603A',
    railHex: '#592E1C',
    accentHex: '#D4A852',
  },
  {
    id: 'burgundy',
    name: 'Royal Burgundy',
    price: 0,
    feltHex: '#6E1C2B',
    railHex: '#41251E',
    accentHex: '#B8C0CC',
  },
  {
    id: 'obsidian',
    name: 'Midnight Obsidian',
    price: 500,
    feltHex: '#1E2530',
    railHex: '#2B1F16',
    accentHex: '#EAB308',
  },
  {
    id: 'purple',
    name: 'Imperial Purple',
    price: 1200,
    feltHex: '#4C1D7A',
    railHex: '#1F172A',
    accentHex: '#CBD5E1',
  },
];

export function getCueSkin(id?: CueSkinId): CueSkinDef {
  return CUE_SKINS.find((c) => c.id === id) ?? CUE_SKINS[0];
}

export interface PlayerProfileState {
  balance: number;
  ownedCueSkins: CueSkinId[];
  equippedCueSkin: CueSkinId;
  ownedTableThemes: TableTheme[];
}

const STORAGE_KEY = 'pool8ball_player_profile_v1';

const DEFAULT_PROFILE: PlayerProfileState = {
  balance: STARTING_BALANCE,
  ownedCueSkins: ['classic'],
  equippedCueSkin: 'classic',
  ownedTableThemes: ['blue', 'green', 'burgundy'],
};

export function loadPlayerProfile(): PlayerProfileState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PROFILE };
    const parsed = JSON.parse(raw) as Partial<PlayerProfileState>;
    const ownedCueSkins: CueSkinId[] = Array.isArray(parsed.ownedCueSkins)
      ? Array.from(new Set<CueSkinId>(['classic', ...parsed.ownedCueSkins]))
      : ['classic'];
    const ownedTableThemes: TableTheme[] = Array.isArray(parsed.ownedTableThemes)
      ? Array.from(new Set<TableTheme>(['blue', 'green', 'burgundy', ...parsed.ownedTableThemes]))
      : ['blue', 'green', 'burgundy'];
    const equippedCueSkin: CueSkinId =
      parsed.equippedCueSkin && ownedCueSkins.includes(parsed.equippedCueSkin)
        ? parsed.equippedCueSkin
        : 'classic';
    const balance =
      typeof parsed.balance === 'number' && Number.isFinite(parsed.balance)
        ? Math.round(parsed.balance)
        : STARTING_BALANCE;

    return {
      balance: balance <= DEBT_RESET_FLOOR ? 0 : balance,
      ownedCueSkins,
      equippedCueSkin,
      ownedTableThemes,
    };
  } catch {
    return { ...DEFAULT_PROFILE };
  }
}

export function savePlayerProfile(profile: PlayerProfileState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // ignore storage errors
  }
}

/**
 * Applies a match bet payout (+bet on win, -bet on loss).
 * Players can go into debt down to -$1,000; hitting or passing -$1,000 resets balance to $0.
 */
export function settleBetBalance(
  currentBalance: number,
  betAmount: number,
  won: boolean
): { nextBalance: number; delta: number; debtResetTriggered: boolean } {
  const cleanBet = Math.max(0, Math.round(betAmount));
  if (cleanBet === 0) {
    return { nextBalance: currentBalance, delta: 0, debtResetTriggered: false };
  }

  const delta = won ? cleanBet : -cleanBet;
  const rawNext = currentBalance + delta;

  if (rawNext <= DEBT_RESET_FLOOR) {
    return { nextBalance: 0, delta, debtResetTriggered: true };
  }

  return { nextBalance: rawNext, delta, debtResetTriggered: false };
}

export function formatMoney(amount: number): string {
  const rounded = Math.round(amount);
  const absFormatted = Math.abs(rounded).toLocaleString('en-US');
  return rounded < 0 ? `-$${absFormatted}` : `$${absFormatted}`;
}
