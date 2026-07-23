import type { JSX } from 'preact';
import { useRoute, useLocation } from 'preact-iso';
import { Thumb } from '@/components/Thumb';
import { Icon } from '@/components/Icon';
import type { IconName } from '@/components/Icon';
import { GameGrid } from '@/components/GameCard';
import { getGame, gamesByCategory } from '@/data/catalog';
import { CATEGORY_LABELS, LAUNCH_LABELS, isNative, isEmbed } from '@/data/types';
import type { LaunchMode } from '@/data/types';

const MODE_META: Record<LaunchMode, { icon: IconName; desc: string }> = {
  solo: { icon: 'user', desc: 'Play on your own against the game or the clock.' },
  local: { icon: 'users', desc: 'Two players, one keyboard — pass-and-play or head-to-head.' },
  online: { icon: 'globe', desc: 'Create a room and share the code — play over the internet or LAN.' },
};

export function GameDetail(): JSX.Element {
  const { params } = useRoute();
  const { route } = useLocation();
  const game = getGame(params.id);

  if (!game) {
    return (
      <main class="container">
        <div class="empty-state">
          <div class="empty-glyph">🕹️</div>
          <h3>That game wandered off.</h3>
          <a class="btn" href="/browse" style="margin-top:12px;">
            Back to the library
          </a>
        </div>
      </main>
    );
  }

  const related = gamesByCategory(game.category)
    .filter((g) => g.id !== game.id)
    .slice(0, 5);

  function play(mode: LaunchMode): void {
    route(`/play/${game!.id}?mode=${mode}`);
  }

  return (
    <main class="detail container">
      <a class="btn btn--ghost btn--sm" href="/browse" style="margin-bottom:16px;">
        <Icon name="back" size={16} /> Library
      </a>
      <div class="detail__grid">
        <div class="detail__art">
          <Thumb game={game} glyph />
        </div>

        <div class="detail__info">
          <div class="badges" style="position:static; margin-bottom:10px;">
            {game.isNew && <span class="badge badge--new">New</span>}
            {game.kind === 'native' && <span class="badge badge--native">Original</span>}
            {isNative(game) && game.supportsOnline && (
              <span class="badge badge--online">Online</span>
            )}
          </div>
          <h1>
            {game.glyph} {game.title}
          </h1>
          <p class="detail__tagline">{game.short}</p>

          <div class="detail__metarow">
            <span class="pill">{CATEGORY_LABELS[game.category]}</span>
            <span class="pill">
              <Icon name="users" size={14} />
              {game.players.min === game.players.max
                ? `${game.players.max}P`
                : `${game.players.min}–${game.players.max}P`}
            </span>
            {game.tags.slice(0, 3).map((t) => (
              <span key={t} class="pill">
                #{t}
              </span>
            ))}
          </div>

          <p class="detail__desc">{game.description}</p>

          <div class="detail__modes">
            {game.modes.map((m) => (
              <button key={m} class="mode-btn" onClick={() => play(m)}>
                <span class="mode-btn__icon">
                  <Icon name={MODE_META[m].icon} size={20} />
                </span>
                <span>
                  <span class="mode-btn__label">{LAUNCH_LABELS[m]}</span>
                  <span class="mode-btn__desc" style="display:block;">
                    {MODE_META[m].desc}
                  </span>
                </span>
                <span class="mode-btn__go">
                  <Icon name="arrow-right" size={18} />
                </span>
              </button>
            ))}
          </div>

          {isNative(game) && game.controls && (
            <div class="controls-card">
              <h4>Controls</h4>
              <ul>
                {game.controls.map((c) => (
                  <li key={c}>
                    <Icon name="controller" size={16} /> {c}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {isEmbed(game) && (
            <p class="attribution">
              {game.source && <>By {game.source}. </>}
              {game.license && <>Licensed under {game.license}. </>}
              {game.homepage && (
                <a href={game.homepage} target="_blank" rel="noopener noreferrer">
                  Source ↗
                </a>
              )}
            </p>
          )}
        </div>
      </div>

      {related.length > 0 && (
        <section class="section" aria-labelledby="rel-h">
          <div class="section__head">
            <h2 id="rel-h" style="font-size:1.4rem;">
              More {CATEGORY_LABELS[game.category]}
            </h2>
          </div>
          <GameGrid games={related} compact />
        </section>
      )}
    </main>
  );
}
