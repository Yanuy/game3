/** Inline SVG icon set. Stroke-based, inherits `currentColor`. */
import type { JSX } from 'preact';

type IconName =
  | 'play'
  | 'search'
  | 'fullscreen'
  | 'fullscreen-exit'
  | 'volume'
  | 'muted'
  | 'back'
  | 'arrow-right'
  | 'user'
  | 'users'
  | 'globe'
  | 'controller'
  | 'sparkles'
  | 'pause'
  | 'refresh'
  | 'copy'
  | 'external'
  | 'grid'
  | 'trophy'
  | 'close';

const PATHS: Record<IconName, JSX.Element> = {
  play: <path d="M8 5v14l11-7z" fill="currentColor" stroke="none" />,
  pause: <path d="M7 5h4v14H7zM13 5h4v14h-4z" fill="currentColor" stroke="none" />,
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </>
  ),
  fullscreen: <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />,
  'fullscreen-exit': <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />,
  volume: (
    <>
      <path d="M4 9v6h4l5 4V5L8 9H4z" />
      <path d="M17 8a5 5 0 0 1 0 8" />
    </>
  ),
  muted: (
    <>
      <path d="M4 9v6h4l5 4V5L8 9H4z" />
      <path d="m17 9 4 6M21 9l-4 6" />
    </>
  ),
  back: <path d="M15 18l-6-6 6-6" />,
  'arrow-right': <path d="M5 12h14M13 6l6 6-6 6" />,
  user: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c0-4 4-6 8-6s8 2 8 6" />
    </>
  ),
  users: (
    <>
      <circle cx="9" cy="8" r="3.2" />
      <path d="M3 20c0-3.3 3-5 6-5s6 1.7 6 5" />
      <path d="M16 5.5a3 3 0 0 1 0 6M17 20c0-2.5-1-4-2.5-4.6" />
    </>
  ),
  globe: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3c2.5 3 2.5 15 0 18M12 3c-2.5 3-2.5 15 0 18" />
    </>
  ),
  controller: (
    <>
      <path d="M7 12H3.5M5.25 10v4" />
      <circle cx="15" cy="11" r="1" />
      <circle cx="18" cy="13" r="1" />
      <path d="M6 8h10a5 5 0 0 1 5 5c0 2-1 4-3 4-1.5 0-2-1-3-2H8c-1 1-1.5 2-3 2-2 0-3-2-3-4a5 5 0 0 1 4-4.9" />
    </>
  ),
  sparkles: (
    <path d="M12 3l1.8 4.2L18 9l-4.2 1.8L12 15l-1.8-4.2L6 9l4.2-1.8L12 3zM19 14l.9 2.1L22 17l-2.1.9L19 20l-.9-2.1L16 17l2.1-.9L19 14z" />
  ),
  refresh: <path d="M20 11a8 8 0 1 0-1.5 5M20 5v6h-6" />,
  copy: (
    <>
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15V5a2 2 0 0 1 2-2h8" />
    </>
  ),
  external: <path d="M14 5h5v5M19 5l-8 8M11 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-5" />,
  grid: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </>
  ),
  trophy: (
    <>
      <path d="M7 4h10v4a5 5 0 0 1-10 0V4z" />
      <path d="M7 6H4v1a3 3 0 0 0 3 3M17 6h3v1a3 3 0 0 1-3 3M9 20h6M12 13v4" />
    </>
  ),
  close: <path d="M6 6l12 12M18 6L6 18" />,
};

export interface IconProps {
  name: IconName;
  size?: number;
  class?: string;
  'aria-hidden'?: boolean;
}

export function Icon({ name, size = 20, class: cls }: IconProps): JSX.Element {
  return (
    <svg
      class={cls}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.9"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      {PATHS[name]}
    </svg>
  );
}

export type { IconName };
