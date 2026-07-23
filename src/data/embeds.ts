/**
 * Curated catalog of embeddable HTML5 games.
 *
 * Two flavours:
 *  1. Self-hosted single-file games under /public/games/* — guaranteed to
 *     embed (same origin) and always available offline.
 *  2. External open-source games hosted on framing-friendly hosts
 *     (mostly github.io, which does not send X-Frame-Options). If a source
 *     ever blocks framing, the player degrades gracefully to "open in a new
 *     tab" — see EmbedFrame.
 *
 * This list is intentionally easy to extend: add an entry and it appears in
 * the catalog. The portal is designed to embed *any* HTML5 game URL.
 */
import type { EmbedGameEntry } from './types';

export const EMBED_GAMES: EmbedGameEntry[] = [
  // --- Self-hosted, always-works demos ------------------------------------
  {
    kind: 'embed',
    id: 'brick-breaker',
    title: 'Brick Breaker',
    short: 'Bounce, break, and clear every neon brick.',
    description:
      'A crisp, self-hosted Breakout built as a single-file HTML5 game — a live demonstration that any web game can be dropped into Arcadia and played instantly. Mouse or arrow keys to move the paddle.',
    category: 'arcade',
    tags: ['breakout', 'self-hosted', 'classic'],
    players: { min: 1, max: 1 },
    modes: ['solo'],
    accent: '#38bdf8',
    accent2: '#6366f1',
    glyph: '🧱',
    orientation: 'any',
    url: '/games/brick-breaker/index.html',
    source: 'Arcadia',
    license: 'MIT',
  },
  {
    kind: 'embed',
    id: 'memory-match',
    title: 'Memory Match',
    short: 'Flip cards, find pairs, beat your best time.',
    description:
      'A polished concentration/memory game, self-hosted and embed-ready. Find every matching pair in as few moves as possible. Great for demonstrating that embedded titles feel native inside Arcadia.',
    category: 'puzzle',
    tags: ['memory', 'self-hosted', 'casual'],
    players: { min: 1, max: 1 },
    modes: ['solo'],
    accent: '#f472b6',
    accent2: '#fb7185',
    glyph: '🃏',
    orientation: 'any',
    url: '/games/memory-match/index.html',
    source: 'Arcadia',
    license: 'MIT',
  },

  // --- External open-source games (framing-friendly hosts) ----------------
  {
    kind: 'embed',
    id: 'hextris',
    title: 'Hextris',
    short: 'A hexagonal spin on the falling-blocks formula.',
    description:
      'Rotate the hexagon to stack same-colored blocks and clear them before they reach the center. An award-winning open-source arcade puzzler. Embedded from the developers’ official GitHub Pages build.',
    category: 'puzzle',
    tags: ['open-source', 'tetris-like', 'reflex'],
    players: { min: 1, max: 1 },
    modes: ['solo'],
    accent: '#f59e0b',
    accent2: '#ef4444',
    glyph: '⬡',
    orientation: 'any',
    url: 'https://hextris.github.io/hextris/',
    source: 'Team Hextris',
    homepage: 'https://github.com/Hextris/hextris',
    license: 'GPL-3.0',
  },
  {
    kind: 'embed',
    id: 'clumsy-bird',
    title: 'Clumsy Bird',
    short: 'Flap through the pipes — one tap, endless nerves.',
    description:
      'A faithful open-source Flappy Bird clone built with the melonJS engine. Tap or click to flap and squeeze through the gaps. Embedded from the author’s official GitHub Pages build.',
    category: 'arcade',
    tags: ['open-source', 'flappy', 'one-button'],
    players: { min: 1, max: 1 },
    modes: ['solo'],
    accent: '#22c55e',
    accent2: '#84cc16',
    glyph: '🐤',
    orientation: 'portrait',
    url: 'https://ellisonleao.github.io/clumsy-bird/',
    source: 'Ellison Leão',
    homepage: 'https://github.com/ellisonleao/clumsy-bird',
    license: 'MIT',
  },
  {
    kind: 'embed',
    id: 'astray',
    title: 'Astray',
    short: 'A 3D marble maze rendered right in your browser.',
    description:
      'Tilt and roll through procedurally generated 3D mazes rendered with WebGL. An open-source classic that shows off what the browser can do. Embedded from the author’s official GitHub Pages build.',
    category: 'puzzle',
    tags: ['open-source', '3d', 'maze', 'webgl'],
    players: { min: 1, max: 1 },
    modes: ['solo'],
    accent: '#a78bfa',
    accent2: '#22d3ee',
    glyph: '🌀',
    orientation: 'landscape',
    url: 'https://wwwtyro.github.io/Astray/',
    source: 'wwwtyro',
    homepage: 'https://github.com/wwwtyro/Astray',
    license: 'Unlicense',
  },
];
