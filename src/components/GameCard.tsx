/** A game tile used across the portal grids. */
import type { JSX } from 'preact';
import { Thumb } from './Thumb';
import { Icon } from './Icon';
import type { GameEntry } from '@/data/types';
import { isNative } from '@/data/types';
import { CATEGORY_LABELS } from '@/data/types';

function playersLabel(g: GameEntry): string {
  if (g.players.max <= 1) return '1 player';
  if (g.players.min === g.players.max) return `${g.players.max} players`;
  return `${g.players.min}–${g.players.max} players`;
}

export function GameCard({ game }: { game: GameEntry }): JSX.Element {
  const online = isNative(game) && game.supportsOnline;
  return (
    <article class="card">
      <a class="card__link" href={`/game/${game.id}`} aria-label={`Open ${game.title}`} />
      <div class="card__thumb">
        <Thumb game={game} />
        <div class="badges">
          {game.isNew && <span class="badge badge--new">New</span>}
          {game.kind === 'native' && <span class="badge badge--native">Original</span>}
          {online && <span class="badge badge--online">Online</span>}
        </div>
        <div class="card__play">
          <span class="play-btn">
            <Icon name="play" size={26} />
          </span>
        </div>
      </div>
      <div class="card__body">
        <h3 class="card__title">{game.title}</h3>
        <p class="card__short">{game.short}</p>
        <div class="card__meta">
          <span class="pill">{CATEGORY_LABELS[game.category]}</span>
          <span>{playersLabel(game)}</span>
        </div>
      </div>
    </article>
  );
}

export function GameGrid({
  games,
  compact,
}: {
  games: GameEntry[];
  compact?: boolean;
}): JSX.Element {
  return (
    <div class={`game-grid ${compact ? 'game-grid--compact' : ''}`}>
      {games.map((g) => (
        <GameCard key={g.id} game={g} />
      ))}
    </div>
  );
}
