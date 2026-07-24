# 🎮 Arcadia

> An open, install-free game portal — embed thousands of HTML5 games from the web **and** play a growing library of original, hand-crafted same-screen & online multiplayer games. Built as a lightweight Preact + TypeScript SPA that deploys to **Cloudflare Pages** in one command.

Arcadia is two things at once:

1. **A universal game launcher.** Any HTML5 game with a URL can be added to the catalog and played in a sandboxed, fullscreen-capable frame — with graceful fallback when a source blocks embedding.
2. **An original game studio.** A small, dependency-free canvas engine powers built-in games designed for **same-screen** play (two players, one keyboard) and **online rooms** you join with a 4-character code — over the internet or your LAN.

Everything is code-split, asset-light (cover art and sound are generated procedurally — there are no image or audio files to ship), theme-consistent, mobile-aware, and fast.

---

## ✨ Features

- **Unified catalog** of native + embedded games with search, category filters, and featured shelves.
- **Nine original games** built on a custom engine:
  - **Neon Pong** — solo vs AI, local 2P, and online. Rally-based speed-up, particles, screen shake.
  - **Gravity Duel** — an original orbital artillery arena where gravity curves every bullet. Solo / local / online.
  - **Pulse Duel** — an original arena duel where your *only* means of movement is the recoil of your own blasts.
  - **Chain Reaction** — cascading-explosion territory strategy. Local, online, or vs AI.
  - **Connect Four** — the drop-and-connect duel with a look-ahead minimax AI. Local & online.
  - **Ultimate Tic-Tac-Toe** — the nested strategy classic with a thinking AI. Local & online.
  - **Void Gunners** — a neon twin-stick wave-survival shooter with 2-player co-op.
  - **Snake Duel** — solo high-score run or a two-snake fight.
  - **2048 Neon** — the addictive slide-and-merge puzzle with buttery animations.
- **Three ways to play together:** shared keyboard (same screen), online rooms via code, or the same rooms over a LAN — with an automatic **WebRTC peer-to-peer** upgrade for direct, low-latency play.
- **Zero-backend static deploy** for the whole portal; online multiplayer is an *optional* Cloudflare Worker.
- **Procedural everything:** cover art is deterministic SVG per game; all sound effects are synthesized with the Web Audio API.
- **Accessible & responsive:** real focusable menus, keyboard + gamepad + touch input, light/dark-agnostic neon theme, reduced-motion support.

---

## 🧱 Tech stack

| Concern | Choice | Why |
| --- | --- | --- |
| UI | **Preact** + **preact-iso** router | ~4 kB runtime, ideal for Cloudflare Pages |
| Language | **TypeScript** (strict) | Safety across engine + netcode |
| Build | **Vite** | Fast dev, per-game code-splitting |
| Rendering | **Canvas 2D** | Broad support, great for 2D arcade games |
| Multiplayer | **Cloudflare Worker + Durable Object** | One object per room = a natural WebSocket relay |
| Hosting | **Cloudflare Pages** | Global static edge, instant deploys |

No UI framework beyond Preact, no game framework, no CSS framework — the engine and design system are self-contained.

---

## 🚀 Quick start

```bash
npm install
npm run dev          # start Vite at http://localhost:5173
npm run build        # typecheck + production build to dist/
npm run preview      # preview the production build locally
```

Node 20+ recommended.

---

## 📦 Project structure

```
.
├── index.html                # App shell
├── src/
│   ├── main.tsx              # Entry — mounts <App/>
│   ├── app.tsx              # Router + layout (hides chrome in the immersive player)
│   ├── engine/              # Framework-agnostic game engine
│   │   ├── loop.ts          # Fixed-timestep loop
│   │   ├── input.ts         # Keyboard / gamepad / touch
│   │   ├── surface.ts       # DPR-aware canvas, letterbox/fill, pointer mapping
│   │   ├── audio.ts         # Web Audio synth (procedural SFX)
│   │   ├── particles.ts     # Pooled particle system
│   │   ├── overlay.ts       # DOM menu/HUD overlay for games
│   │   ├── math.ts          # Vectors, seeded RNG, helpers
│   │   └── types.ts         # GameContext / GameHandle / NetChannel contracts
│   ├── games/
│   │   ├── common.ts        # GameShell — wires engine pieces per game
│   │   ├── registry.ts      # Native game entries (lazy-loaded)
│   │   ├── neon-pong/        # …one folder per game
│   │   ├── gravity-duel/
│   │   ├── snake-duel/
│   │   ├── ultimate-ttt/
│   │   └── blocks-2048/
│   ├── net/                 # Client multiplayer (RoomSession → NetChannel)
│   ├── data/                # Catalog: types, embeds, native registry, queries
│   ├── components/          # Header, GameCard, Thumb, Icon, …
│   ├── pages/               # Home, Browse, GameDetail, Play, NotFound
│   ├── lib/art.ts           # Procedural SVG cover art
│   └── styles/              # Design tokens + component CSS
├── worker/                  # Cloudflare Worker: room relay (Durable Object)
├── public/
│   ├── games/               # Self-hosted, always-embeddable demo games
│   ├── _headers, _redirects # Cloudflare Pages config (SPA fallback, caching)
│   └── favicon.svg
└── wrangler.toml            # Worker (multiplayer) config
```

---

## ☁️ Deploying to Cloudflare

### 1. The portal (static — required)

**Via the dashboard (Git):** create a Pages project pointing at this repo with build command `npm run build` and output directory `dist`.

**Via CLI:**

```bash
npm run build
npx wrangler pages deploy dist
```

`public/_redirects` provides the SPA fallback and `public/_headers` handles caching + baseline security headers. That's the entire site — same-screen games and embedded games work with **no backend at all**.

### 2. The room server (optional — for online play)

Online/LAN rooms use a WebSocket relay backed by a Durable Object.

```bash
npm run worker:deploy          # wrangler deploy (uses wrangler.toml)
```

This publishes `arcadia-rooms` at `https://arcadia-rooms.<your-subdomain>.workers.dev`. Point the front-end at it and rebuild:

```bash
# .env (or Pages build environment variable)
VITE_ROOM_URL="wss://arcadia-rooms.<your-subdomain>.workers.dev/api/room"
```

```bash
npm run build && npx wrangler pages deploy dist
```

If `VITE_ROOM_URL` is unset the client falls back to `wss://<same-origin>/api/room`, so you can alternatively route `/api/*` on your Pages custom domain to the worker and skip the env var. When no relay is reachable, online mode simply reports a friendly connection error — solo and local play are unaffected.

> **Durable Objects** are available on the Workers Free plan. The relay stores no state — it only forwards messages between the peers currently connected to a room code.

---

## 🕹️ Adding games

### Embed any HTML5 game

Add an entry to `src/data/embeds.ts`:

```ts
{
  kind: 'embed',
  id: 'my-game',
  title: 'My Game',
  short: 'One-line hook.',
  description: 'Longer blurb for the detail page.',
  category: 'arcade',
  tags: ['fun'],
  players: { min: 1, max: 1 },
  modes: ['solo'],
  accent: '#38bdf8', accent2: '#6366f1', glyph: '🎯',
  url: 'https://example.com/my-game/',   // or /games/my-game/index.html to self-host
  source: 'Author', license: 'MIT', homepage: 'https://…',
}
```

Self-hosted games (under `public/games/`) are guaranteed to embed. External games embed subject to the source's framing policy — Arcadia detects slow/blocked loads and offers an "open in new tab" fallback.

### Build an original game

Create `src/games/<id>/index.ts` exporting a `GameFactory`, and register it in `src/games/registry.ts`. The `GameShell` helper wires up everything:

```ts
import type { GameContext, GameHandle } from '@/engine/types';
import { GameShell } from '@/games/common';

export default function createMyGame(ctx: GameContext): GameHandle {
  const shell = new GameShell(ctx.root, { design: { width: 960, height: 540 }, background: '#070a12' });
  shell.onUpdate((dt) => { /* advance simulation */ });
  shell.onRender(() => { /* draw with shell.ctx */ });
  shell.start();
  return { destroy: () => shell.destroy() };
}
```

`ctx` gives you `audio`, the play `mode` (`solo` / `local` / `online-host` / `online-guest`), an optional `net` channel, `exit()`, and `reportScore()`.

---

## 🌐 Multiplayer design

Arcadia uses a **host-authoritative** model that keeps netcode simple and cheat-resistant:

- Every peer opens a WebSocket to the same **Durable Object** (keyed by the room code). The object assigns a stable slot index (0 = host), relays `peer` messages, and tracks presence.
- The **host** runs the authoritative simulation and broadcasts state snapshots (~30 Hz). **Guests** send their inputs and render the host's snapshots with light smoothing. Turn-based games (Connect Four, Chain Reaction, Ultimate Tic-Tac-Toe) instead exchange deterministic moves.
- Games consume this through the transport-agnostic `NetChannel` interface, so the same game code runs solo, local, or online.

### WebRTC direct-connect

For 2-player rooms the session then **transparently upgrades to a WebRTC data channel**: the WebSocket is used only to exchange signaling (offer/answer/ICE), after which game traffic flows peer-to-peer. On a LAN this connects directly through host ICE candidates for sub-millisecond latency; over the internet it uses STUN, and it falls back to the relay automatically if a direct path can't be established. The player HUD shows the live transport (`P2P` vs `Relay`) and round-trip time. This is invisible to games — they only ever see `NetChannel`. Configure STUN with `VITE_STUN_URLS`, or disable the upgrade with `VITE_DISABLE_RTC=1`.

---

## 🎨 Design notes

- **No binary assets.** Cover art is deterministic SVG derived from each game's id (`src/lib/art.ts`); all sound is synthesized (`src/engine/audio.ts`). The whole site is tiny and fully offline-capable after first load.
- **Fixed-timestep** simulation (`engine/loop.ts`) keeps physics deterministic and frame-rate independent — important for consistent online play.
- **Letterboxed design resolutions** let arcade games assume a stable playfield while staying crisp on any display and DPR.

---

## 🗺️ Roadmap ideas

- A TURN server for symmetric-NAT internet play (WebRTC P2P + relay fallback already ship).
- Online play for the real-time co-op/versus games (Snake Duel, Void Gunners).
- Gamepad remapping UI and 4-player local modes.
- Persistent leaderboards (Cloudflare KV / D1).
- More originals: a rhythm game, an asymmetric party game, a co-op puzzler.
- PWA install + offline shell.

---

## 📄 License

MIT for the Arcadia portal, engine, and original games. Embedded third-party games remain under their respective licenses — see each catalog entry's attribution.
