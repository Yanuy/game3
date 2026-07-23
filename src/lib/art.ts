/**
 * Procedural cover art. Each game gets a unique, deterministic geometric
 * composition derived from its id — no image assets required, crisp at any
 * size, and consistent between visits.
 */
import { Rng, seedFromString } from '@/engine/math';

export interface ArtShape {
  kind: 'circle' | 'rect' | 'tri' | 'ring';
  x: number;
  y: number;
  s: number;
  rot: number;
  opacity: number;
  fill: string;
}

export interface ArtSpec {
  id: string;
  accent: string;
  accent2: string;
  glyph: string;
  shapes: ArtShape[];
  gradId: string;
}

const VIEW = 100;

export function buildArt(game: {
  id: string;
  accent: string;
  accent2?: string;
  glyph?: string;
}): ArtSpec {
  const rng = new Rng(seedFromString(game.id));
  const accent = game.accent;
  const accent2 = game.accent2 ?? game.accent;
  const palette = [accent, accent2, '#ffffff'];
  const kinds: ArtShape['kind'][] = ['circle', 'rect', 'tri', 'ring'];

  const shapeCount = 5 + Math.floor(rng.next() * 4);
  const shapes: ArtShape[] = [];
  for (let i = 0; i < shapeCount; i++) {
    shapes.push({
      kind: rng.pick(kinds),
      x: rng.range(-10, VIEW + 10),
      y: rng.range(-10, VIEW + 10),
      s: rng.range(10, 42),
      rot: rng.range(0, 360),
      opacity: rng.range(0.06, 0.22),
      fill: rng.pick(palette),
    });
  }

  return {
    id: game.id,
    accent,
    accent2,
    glyph: game.glyph ?? '🎮',
    shapes,
    gradId: `g-${game.id.replace(/[^a-z0-9]/gi, '')}`,
  };
}

/** Build an inline SVG string for a game's cover (used as CSS background too). */
export function artToSvg(spec: ArtSpec, opts: { glyph?: boolean } = {}): string {
  const showGlyph = opts.glyph ?? true;
  const shapes = spec.shapes
    .map((s) => {
      const common = `fill="${s.fill}" opacity="${s.opacity.toFixed(3)}" transform="rotate(${s.rot.toFixed(1)} ${s.x.toFixed(1)} ${s.y.toFixed(1)})"`;
      switch (s.kind) {
        case 'circle':
          return `<circle cx="${s.x.toFixed(1)}" cy="${s.y.toFixed(1)}" r="${(s.s / 2).toFixed(1)}" ${common}/>`;
        case 'ring':
          return `<circle cx="${s.x.toFixed(1)}" cy="${s.y.toFixed(1)}" r="${(s.s / 2).toFixed(1)}" fill="none" stroke="${s.fill}" stroke-width="${(s.s / 10).toFixed(1)}" opacity="${s.opacity.toFixed(3)}"/>`;
        case 'rect':
          return `<rect x="${(s.x - s.s / 2).toFixed(1)}" y="${(s.y - s.s / 2).toFixed(1)}" width="${s.s.toFixed(1)}" height="${s.s.toFixed(1)}" rx="${(s.s / 6).toFixed(1)}" ${common}/>`;
        case 'tri': {
          const h = s.s;
          const p = `${s.x.toFixed(1)},${(s.y - h / 2).toFixed(1)} ${(s.x - h / 2).toFixed(1)},${(s.y + h / 2).toFixed(1)} ${(s.x + h / 2).toFixed(1)},${(s.y + h / 2).toFixed(1)}`;
          return `<polygon points="${p}" ${common}/>`;
        }
      }
    })
    .join('');

  return `<svg viewBox="0 0 ${VIEW} ${VIEW}" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="${spec.gradId}" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="${spec.accent}"/>
        <stop offset="1" stop-color="${spec.accent2}"/>
      </linearGradient>
    </defs>
    <rect width="${VIEW}" height="${VIEW}" fill="url(#${spec.gradId})"/>
    <rect width="${VIEW}" height="${VIEW}" fill="#070a12" opacity="0.55"/>
    ${shapes}
    ${showGlyph ? `<text x="50" y="54" font-size="34" text-anchor="middle" dominant-baseline="middle">${spec.glyph}</text>` : ''}
  </svg>`;
}
