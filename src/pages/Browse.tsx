import type { JSX } from 'preact';
import { useState, useEffect } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import { GameGrid } from '@/components/GameCard';
import { Icon } from '@/components/Icon';
import {
  ALL_GAMES,
  searchGames,
  activeCategories,
  onlineGames,
  multiplayerGames,
} from '@/data/catalog';
import { CATEGORY_LABELS } from '@/data/types';
import type { GameCategory, GameEntry } from '@/data/types';

function applyFilters(query: Record<string, string>): { games: GameEntry[]; heading: string } {
  const { q, cat, filter } = query;
  let base: GameEntry[] = ALL_GAMES;
  let heading = 'All games';

  if (filter === 'online') {
    base = onlineGames();
    heading = 'Online-ready games';
  } else if (filter === 'original') {
    base = ALL_GAMES.filter((g) => g.kind === 'native');
    heading = 'Original games';
  } else if (filter === 'multiplayer') {
    base = multiplayerGames();
    heading = 'Multiplayer games';
  }

  if (cat && cat in CATEGORY_LABELS) {
    base = base.filter((g) => g.category === (cat as GameCategory));
    heading = CATEGORY_LABELS[cat as GameCategory];
  }

  if (q && q.trim()) {
    const results = searchGames(q);
    const allowed = new Set(base.map((g) => g.id));
    base = results.filter((g) => allowed.has(g.id));
    heading = `Results for “${q}”`;
  }

  return { games: base, heading };
}

export function Browse(): JSX.Element {
  const { query, route } = useLocation();
  const [term, setTerm] = useState(query.q ?? '');

  // Keep the local search box in sync when navigating via links.
  useEffect(() => {
    setTerm(query.q ?? '');
  }, [query.q]);

  const { games, heading } = applyFilters(query);
  const cats = activeCategories();
  const activeCat = query.cat;
  const activeFilter = query.filter;

  function go(next: Record<string, string | undefined>): void {
    const merged = { ...query, ...next };
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(merged)) {
      if (v) params.set(k, v);
    }
    const qs = params.toString();
    route(`/browse${qs ? `?${qs}` : ''}`);
  }

  function submitSearch(e: Event): void {
    e.preventDefault();
    go({ q: term.trim() || undefined });
  }

  return (
    <main class="container" style="padding-top:24px;">
      <div class="section__head" style="align-items:center;">
        <h1 style="font-size:clamp(1.6rem,4vw,2.4rem);">{heading}</h1>
        <form class="search" role="search" onSubmit={submitSearch} style="max-width:320px;flex:1;">
          <span class="search__icon">
            <Icon name="search" size={18} />
          </span>
          <input
            type="search"
            placeholder="Filter the library…"
            value={term}
            aria-label="Search games"
            onInput={(e) => setTerm((e.target as HTMLInputElement).value)}
          />
        </form>
      </div>

      <div class="chips" style="margin-bottom:24px;">
        <button
          class={`chip ${!activeCat && !activeFilter ? 'is-active' : ''}`}
          onClick={() => route('/browse')}
        >
          All
        </button>
        <button
          class={`chip ${activeFilter === 'original' ? 'is-active' : ''}`}
          onClick={() => go({ filter: 'original', cat: undefined })}
        >
          Originals
        </button>
        <button
          class={`chip ${activeFilter === 'online' ? 'is-active' : ''}`}
          onClick={() => go({ filter: 'online', cat: undefined })}
        >
          Online
        </button>
        {cats.map((c) => (
          <button
            key={c.id}
            class={`chip ${activeCat === c.id ? 'is-active' : ''}`}
            onClick={() => go({ cat: c.id, filter: undefined })}
          >
            {c.label}
            <span class="chip__count">{c.count}</span>
          </button>
        ))}
      </div>

      {games.length > 0 ? (
        <GameGrid games={games} />
      ) : (
        <div class="empty-state">
          <div class="empty-glyph">🎯</div>
          <h3>No games match that.</h3>
          <p>Try a different search or clear the filters.</p>
          <button class="btn" style="margin-top:14px;" onClick={() => route('/browse')}>
            Clear filters
          </button>
        </div>
      )}

      <div style="height:60px;" />
    </main>
  );
}
