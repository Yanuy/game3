/**
 * The unified game catalog — the single source of truth the UI queries.
 * Combines native and embedded games and exposes search / filter helpers.
 */
import { NATIVE_GAMES } from '@/games/registry';
import { EMBED_GAMES } from './embeds';
import type { GameCategory, GameEntry } from './types';
import { CATEGORY_LABELS } from './types';

export const ALL_GAMES: GameEntry[] = [...NATIVE_GAMES, ...EMBED_GAMES];

const BY_ID = new Map(ALL_GAMES.map((g) => [g.id, g]));

export function getGame(id: string): GameEntry | undefined {
  return BY_ID.get(id);
}

export function featuredGames(): GameEntry[] {
  return ALL_GAMES.filter((g) => g.featured);
}

export function newGames(): GameEntry[] {
  return ALL_GAMES.filter((g) => g.isNew);
}

export function gamesByCategory(cat: GameCategory): GameEntry[] {
  return ALL_GAMES.filter((g) => g.category === cat);
}

/** Categories that actually have games, with counts, in display order. */
export function activeCategories(): { id: GameCategory; label: string; count: number }[] {
  const counts = new Map<GameCategory, number>();
  for (const g of ALL_GAMES) counts.set(g.category, (counts.get(g.category) ?? 0) + 1);
  return (Object.keys(CATEGORY_LABELS) as GameCategory[])
    .filter((c) => counts.has(c))
    .map((c) => ({ id: c, label: CATEGORY_LABELS[c], count: counts.get(c)! }));
}

export function multiplayerGames(): GameEntry[] {
  return ALL_GAMES.filter((g) => g.players.max > 1);
}

export function onlineGames(): GameEntry[] {
  return ALL_GAMES.filter((g) => g.kind === 'native' && g.supportsOnline);
}

/** Simple weighted fuzzy-ish search across title/tags/description. */
export function searchGames(query: string): GameEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return ALL_GAMES;
  const terms = q.split(/\s+/);
  const scored: { game: GameEntry; score: number }[] = [];
  for (const g of ALL_GAMES) {
    const hay = {
      title: g.title.toLowerCase(),
      tags: g.tags.join(' ').toLowerCase(),
      cat: g.category.toLowerCase(),
      desc: (g.short + ' ' + g.description).toLowerCase(),
    };
    let score = 0;
    for (const t of terms) {
      if (hay.title.includes(t)) score += hay.title.startsWith(t) ? 12 : 8;
      if (hay.tags.includes(t)) score += 6;
      if (hay.cat.includes(t)) score += 4;
      if (hay.desc.includes(t)) score += 1;
    }
    if (score > 0) scored.push({ game: g, score });
  }
  return scored.sort((a, b) => b.score - a.score).map((s) => s.game);
}

export { CATEGORY_LABELS };
