/**
 * Catalog data model. A "game entry" is either a NATIVE game (built with our
 * engine, lazy-loaded) or an EMBED (an external HTML5 game shown in a
 * sandboxed iframe). The UI treats both uniformly.
 */
import type { GameFactory } from '@/engine/types';

/** High-level modes offered on a game's launch screen. */
export type LaunchMode = 'solo' | 'local' | 'online';

export const LAUNCH_LABELS: Record<LaunchMode, string> = {
  solo: 'Single Player',
  local: 'Local Multiplayer',
  online: 'Online / LAN',
};

export type GameCategory =
  | 'arcade'
  | 'action'
  | 'puzzle'
  | 'board'
  | 'racing'
  | 'sports'
  | 'shooter'
  | 'strategy'
  | 'party'
  | 'io'
  | 'retro'
  | 'experimental';

export const CATEGORY_LABELS: Record<GameCategory, string> = {
  arcade: 'Arcade',
  action: 'Action',
  puzzle: 'Puzzle',
  board: 'Board & Card',
  racing: 'Racing',
  sports: 'Sports',
  shooter: 'Shooter',
  strategy: 'Strategy',
  party: 'Party',
  io: '.io / Multiplayer',
  retro: 'Retro',
  experimental: 'Experimental',
};

export interface BaseGameEntry {
  id: string;
  title: string;
  /** One-line hook shown on cards. */
  short: string;
  /** Longer description for the detail page. */
  description: string;
  category: GameCategory;
  tags: string[];
  players: { min: number; max: number };
  modes: LaunchMode[];
  featured?: boolean;
  isNew?: boolean;
  /** Primary accent color (hex) for procedurally drawn art. */
  accent: string;
  /** Secondary accent for gradients. */
  accent2?: string;
  /** Emoji/glyph used in the generated thumbnail. */
  glyph?: string;
  orientation?: 'any' | 'landscape' | 'portrait';
}

export interface NativeGameEntry extends BaseGameEntry {
  kind: 'native';
  /** Dynamic import of the game module (code-split per game). */
  load: () => Promise<{ default: GameFactory }>;
  /** Human-readable control hints, one per player/action group. */
  controls?: string[];
  /** True if the game supports online rooms via the net layer. */
  supportsOnline?: boolean;
}

export interface EmbedGameEntry extends BaseGameEntry {
  kind: 'embed';
  /** URL loaded into a sandboxed iframe. */
  url: string;
  /** Attribution: author/studio. */
  source?: string;
  /** Link to the original page. */
  homepage?: string;
  /** License note. */
  license?: string;
  /** Override the default iframe sandbox attribute. */
  sandbox?: string;
  /** Extra allow attributes (e.g. "fullscreen; gamepad"). */
  allow?: string;
}

export type GameEntry = NativeGameEntry | EmbedGameEntry;

export function isNative(e: GameEntry): e is NativeGameEntry {
  return e.kind === 'native';
}
export function isEmbed(e: GameEntry): e is EmbedGameEntry {
  return e.kind === 'embed';
}
