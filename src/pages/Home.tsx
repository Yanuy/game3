import type { JSX } from 'preact';
import { GameGrid } from '@/components/GameCard';
import { Thumb } from '@/components/Thumb';
import { Icon } from '@/components/Icon';
import {
  ALL_GAMES,
  featuredGames,
  onlineGames,
  activeCategories,
} from '@/data/catalog';
import { NATIVE_GAMES } from '@/games/registry';
import type { GameEntry } from '@/data/types';

function FeatureCard({ game }: { game: GameEntry }): JSX.Element {
  return (
    <article class="feature-card">
      <Thumb game={game} glyph={false} />
      <div class="feature-card__scrim" />
      <div class="feature-card__body">
        <div class="badges" style="position:static; margin-bottom:4px;">
          {game.isNew && <span class="badge badge--new">New</span>}
          <span class="badge badge--native">Original</span>
        </div>
        <h3>
          {game.glyph} {game.title}
        </h3>
        <p>{game.description}</p>
        <div class="feature-card__cta">
          <a class="btn btn--primary" href={`/game/${game.id}`}>
            <Icon name="play" size={18} /> Play now
          </a>
        </div>
      </div>
    </article>
  );
}

export function Home(): JSX.Element {
  const features = featuredGames().slice(0, 3);
  const online = onlineGames();
  const cats = activeCategories();

  return (
    <main>
      <section class="hero">
        <div class="container hero__inner">
          <span class="hero__eyebrow">
            <Icon name="sparkles" size={16} /> {ALL_GAMES.length}+ games · same-screen &amp; online
          </span>
          <h1>
            Your entire arcade,
            <br />
            <span class="gradient-text">one click away.</span>
          </h1>
          <p class="lead">
            Play thousands of embeddable HTML5 games and a growing library of original,
            hand-crafted titles — built for same-screen duels and online rooms you can share with a
            code. No installs, no accounts.
          </p>
          <div class="hero__cta">
            <a class="btn btn--primary btn--lg" href="/browse">
              <Icon name="grid" size={18} /> Browse all games
            </a>
            <a class="btn btn--lg" href="/browse?filter=online">
              <Icon name="users" size={18} /> Play with friends
            </a>
          </div>
          <div class="hero__stats">
            <div>
              <b>{NATIVE_GAMES.length}</b> original games
            </div>
            <div>
              <b>{online.length}</b> online-ready
            </div>
            <div>
              <b>{cats.length}</b> categories
            </div>
          </div>
        </div>
      </section>

      <div class="container">
        {features.length > 0 && (
          <section class="section" aria-labelledby="feat-h">
            <div class="section__head">
              <div>
                <h2 id="feat-h">Featured originals</h2>
                <p>Made in-house with our engine — crisp, fast, and free.</p>
              </div>
              <a class="section__link" href="/browse?filter=original">
                All originals →
              </a>
            </div>
            <div
              style="display:grid; gap:18px; grid-template-columns:repeat(auto-fit,minmax(300px,1fr));"
            >
              {features.map((g) => (
                <FeatureCard key={g.id} game={g} />
              ))}
            </div>
          </section>
        )}

        <section class="section" aria-labelledby="cat-h">
          <div class="section__head">
            <div>
              <h2 id="cat-h">Browse by category</h2>
            </div>
          </div>
          <div class="chips">
            {cats.map((c) => (
              <a key={c.id} class="chip" href={`/browse?cat=${c.id}`}>
                {c.label}
                <span class="chip__count">{c.count}</span>
              </a>
            ))}
          </div>
        </section>

        {online.length > 0 && (
          <section class="section" aria-labelledby="mp-h">
            <div class="section__head">
              <div>
                <h2 id="mp-h">Play together</h2>
                <p>Same keyboard, same room code, or same LAN — grab a friend.</p>
              </div>
              <a class="section__link" href="/browse?filter=online">
                See all →
              </a>
            </div>
            <GameGrid games={online} />
          </section>
        )}

        <section class="section" aria-labelledby="all-h">
          <div class="section__head">
            <div>
              <h2 id="all-h">Fresh in the library</h2>
              <p>The full catalog keeps growing.</p>
            </div>
            <a class="section__link" href="/browse">
              Browse all →
            </a>
          </div>
          <GameGrid games={ALL_GAMES.slice(0, 10)} />
        </section>
      </div>
    </main>
  );
}
