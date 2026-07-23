/** Sticky top navigation with brand, links, and search. */
import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import { Icon } from './Icon';

export function Header(): JSX.Element {
  const { route, path } = useLocation();
  const [q, setQ] = useState('');

  function submit(e: Event): void {
    e.preventDefault();
    const term = q.trim();
    route(term ? `/browse?q=${encodeURIComponent(term)}` : '/browse');
  }

  const nav = [
    { href: '/', label: 'Home' },
    { href: '/browse', label: 'Browse' },
    { href: '/browse?filter=online', label: 'Multiplayer' },
    { href: '/browse?filter=original', label: 'Originals' },
  ];

  return (
    <header class="site-header">
      <div class="container">
        <a class="brand" href="/" aria-label="Arcadia home">
          <span class="brand__mark">◆</span>
          <span>
            Arca<span class="gradient-text">dia</span>
          </span>
        </a>
        <nav class="site-nav" aria-label="Primary">
          {nav.map((n) => (
            <a
              key={n.href}
              href={n.href}
              aria-current={path === n.href.split('?')[0] && n.href === '/' ? 'page' : undefined}
            >
              {n.label}
            </a>
          ))}
        </nav>
        <div class="header-spacer" />
        <form class="search header-search" role="search" onSubmit={submit}>
          <span class="search__icon">
            <Icon name="search" size={18} />
          </span>
          <input
            type="search"
            placeholder="Search games…"
            value={q}
            aria-label="Search games"
            onInput={(e) => setQ((e.target as HTMLInputElement).value)}
          />
        </form>
      </div>
    </header>
  );
}
