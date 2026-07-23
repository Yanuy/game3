/** Renders a game's procedural cover art as inline SVG. */
import { useMemo } from 'preact/hooks';
import type { JSX } from 'preact';
import { buildArt, artToSvg } from '@/lib/art';
import type { GameEntry } from '@/data/types';

export interface ThumbProps {
  game: Pick<GameEntry, 'id' | 'accent' | 'accent2' | 'glyph'>;
  glyph?: boolean;
  class?: string;
}

export function Thumb({ game, glyph = true, class: cls }: ThumbProps): JSX.Element {
  const svg = useMemo(() => artToSvg(buildArt(game), { glyph }), [game.id, glyph]);
  return (
    <div
      class={`thumb-fallback ${cls ?? ''}`}
      // Procedural, deterministic SVG derived from the game id — safe.
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
