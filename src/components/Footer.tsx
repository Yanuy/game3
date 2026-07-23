import type { JSX } from 'preact';

export function Footer(): JSX.Element {
  return (
    <footer class="site-footer">
      <div class="container">
        <div>
          <strong style="color:var(--text-dim)">Arcadia</strong> — an open game portal. Play
          everything, install nothing.
        </div>
        <div style="display:flex; gap:22px; flex-wrap:wrap;">
          <a href="/browse">All games</a>
          <a href="/browse?filter=online">Multiplayer</a>
          <a
            href="https://developers.cloudflare.com/pages/"
            target="_blank"
            rel="noopener noreferrer"
          >
            Runs on Cloudflare
          </a>
        </div>
      </div>
    </footer>
  );
}
