import type { JSX } from 'preact';

export function NotFound(): JSX.Element {
  return (
    <main class="container">
      <div class="empty-state">
        <div class="empty-glyph">👾</div>
        <h1 style="font-size:2rem;">404 — nothing to play here</h1>
        <p>This page pressed the wrong button.</p>
        <a class="btn btn--primary" href="/" style="margin-top:16px;">
          Back to Arcadia
        </a>
      </div>
    </main>
  );
}
