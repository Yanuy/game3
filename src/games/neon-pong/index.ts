/**
 * Neon Pong — the classic duel with modern juice and online play.
 * Supports solo (vs AI), local 2-player, and online host-authoritative rooms.
 */
import type { GameContext, GameHandle, NetChannel } from '@/engine/types';
import { GameShell } from '@/games/common';
import { clamp, circle, roundRect, withGlow } from '@/engine';

const W = 960;
const H = 540;
const PAD_W = 14;
const PAD_H = 96;
const PAD_MARGIN = 34;
const PAD_SPEED = 560;
const BALL_R = 9;
const BALL_SPEED = 400;
const BALL_MAX = 920;
const SPEEDUP = 1.05;
const WIN_SCORE = 7;
const LEFT_FACE = PAD_MARGIN + PAD_W;
const RIGHT_FACE = W - PAD_MARGIN - PAD_W;

type Phase = 'ready' | 'serving' | 'play' | 'over' | 'lost-peer';

interface State {
  p0: number; // left paddle center y
  p1: number; // right paddle center y
  p0v: number;
  p1v: number;
  bx: number;
  by: number;
  bvx: number;
  bvy: number;
  s0: number;
  s1: number;
  phase: Phase;
  serveDir: number; // +1 serve toward right, -1 toward left
  serveTimer: number;
}

export default function createNeonPong(ctx: GameContext): GameHandle {
  const shell = new GameShell(ctx.root, { design: { width: W, height: H }, background: '#060912' });
  const { keyboard, overlay, particles } = shell;
  const net: NetChannel | null = ctx.net ?? null;
  const isHost = ctx.mode !== 'online-guest';
  const online = ctx.mode === 'online-host' || ctx.mode === 'online-guest';
  const vsAI = ctx.mode === 'solo';

  let shake = 0;
  let guestDir = 0; // input received from remote guest (for host)
  let lastSentDir = 99; // for guest → host throttling
  let snapAccum = 0;
  const trail: { x: number; y: number }[] = [];

  const st: State = {
    p0: H / 2,
    p1: H / 2,
    p0v: 0,
    p1v: 0,
    bx: W / 2,
    by: H / 2,
    bvx: 0,
    bvy: 0,
    s0: 0,
    s1: 0,
    phase: 'ready',
    serveDir: Math.random() < 0.5 ? 1 : -1,
    serveTimer: 0,
  };

  // ---- Networking -------------------------------------------------------
  let offMsg: (() => void) | undefined;
  let offPres: (() => void) | undefined;
  if (net) {
    offMsg = net.onMessage((data) => {
      const m = data as Record<string, unknown>;
      if (isHost && m.t === 'I') {
        guestDir = Number(m.d) || 0;
      } else if (!isHost && m.t === 'S') {
        // Guest: adopt authoritative snapshot.
        st.bx = m.bx as number;
        st.by = m.by as number;
        st.bvx = m.bvx as number;
        st.bvy = m.bvy as number;
        st.p0 = m.p0 as number;
        st.p1 = m.p1 as number;
        st.s0 = m.s0 as number;
        st.s1 = m.s1 as number;
        st.phase = m.ph as Phase;
      }
    });
    offPres = net.onPresence((count) => {
      if (count < 2 && st.phase !== 'over') {
        st.phase = 'lost-peer';
        showLostPeer();
      }
    });
  }

  function sendSnapshot(): void {
    net?.send({
      t: 'S',
      bx: round(st.bx),
      by: round(st.by),
      bvx: round(st.bvx),
      bvy: round(st.bvy),
      p0: round(st.p0),
      p1: round(st.p1),
      s0: st.s0,
      s1: st.s1,
      ph: st.phase,
    });
  }

  // ---- Serve / reset ----------------------------------------------------
  function serve(dir: number): void {
    st.bx = W / 2;
    st.by = H / 2;
    const angle = (Math.random() * 0.6 - 0.3) * Math.PI; // -54°..54°
    st.bvx = Math.cos(angle) * BALL_SPEED * dir;
    st.bvy = Math.sin(angle) * BALL_SPEED;
    st.phase = 'play';
    trail.length = 0;
  }

  function beginServe(dir: number): void {
    st.serveDir = dir;
    st.phase = 'serving';
    st.serveTimer = online || vsAI ? 0.9 : 0.6;
    st.bx = W / 2;
    st.by = H / 2;
    st.bvx = 0;
    st.bvy = 0;
  }

  function point(scorer: 0 | 1): void {
    if (scorer === 0) st.s0++;
    else st.s1++;
    shell.audio.score();
    shake = Math.min(18, shake + 12);
    particles.emit(st.bx, st.by, {
      count: 26,
      speed: 260,
      color: ['#6ee7ff', '#a855f7', '#ffffff'],
      life: 0.7,
    });
    if (st.s0 >= WIN_SCORE || st.s1 >= WIN_SCORE) {
      st.phase = 'over';
      shell.audio.win();
      showOver();
    } else {
      beginServe(scorer === 0 ? 1 : -1); // serve toward the loser
    }
  }

  // ---- Ball physics (host / offline authoritative) ----------------------
  function stepBall(dt: number): void {
    const steps = 4;
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      st.bx += st.bvx * h;
      st.by += st.bvy * h;

      if (st.by - BALL_R < 0 && st.bvy < 0) {
        st.by = BALL_R;
        st.bvy = -st.bvy;
        wallFx();
      } else if (st.by + BALL_R > H && st.bvy > 0) {
        st.by = H - BALL_R;
        st.bvy = -st.bvy;
        wallFx();
      }

      // Left paddle
      if (st.bvx < 0 && st.bx - BALL_R <= LEFT_FACE && st.bx > PAD_MARGIN) {
        if (Math.abs(st.by - st.p0) <= PAD_H / 2 + BALL_R) {
          hitPaddle(0);
          st.bx = LEFT_FACE + BALL_R;
        }
      }
      // Right paddle
      if (st.bvx > 0 && st.bx + BALL_R >= RIGHT_FACE && st.bx < W - PAD_MARGIN) {
        if (Math.abs(st.by - st.p1) <= PAD_H / 2 + BALL_R) {
          hitPaddle(1);
          st.bx = RIGHT_FACE - BALL_R;
        }
      }
    }

    if (st.bx < -30) point(1);
    else if (st.bx > W + 30) point(0);
  }

  function hitPaddle(side: 0 | 1): void {
    const pv = side === 0 ? st.p0v : st.p1v;
    const py = side === 0 ? st.p0 : st.p1;
    st.bvx = -st.bvx * SPEEDUP;
    const offset = (st.by - py) / (PAD_H / 2);
    st.bvy += offset * 260 + pv * 0.25;
    // Clamp overall speed.
    const sp = Math.hypot(st.bvx, st.bvy);
    if (sp > BALL_MAX) {
      const k = BALL_MAX / sp;
      st.bvx *= k;
      st.bvy *= k;
    }
    shake = Math.min(14, shake + 6);
    shell.audio.bounce();
    particles.emit(st.bx, st.by, {
      count: 10,
      speed: 200,
      angle: side === 0 ? 0 : Math.PI,
      spread: Math.PI,
      color: side === 0 ? '#6ee7ff' : '#f472b6',
      life: 0.4,
    });
  }

  function wallFx(): void {
    shell.audio.blip(320);
    particles.emit(st.bx, st.by, { count: 6, speed: 140, life: 0.3, color: '#9fb4ff' });
  }

  // ---- Input ------------------------------------------------------------
  function localDir(side: 0 | 1): number {
    if (side === 0) {
      // Left: W/S (solo also allows arrows)
      let d = keyboard.axis(['KeyW'], ['KeyS']);
      if (vsAI && d === 0) d = keyboard.axis(['ArrowUp'], ['ArrowDown']);
      return d;
    }
    return keyboard.axis(['ArrowUp'], ['ArrowDown']);
  }

  function aiDir(): number {
    // Predict where the ball crosses the right paddle plane.
    let target = st.by;
    if (st.bvx > 0) {
      const time = (RIGHT_FACE - st.bx) / st.bvx;
      let predicted = st.by + st.bvy * time;
      // reflect off walls
      const span = H;
      predicted = Math.abs(predicted % (2 * span));
      if (predicted > span) predicted = 2 * span - predicted;
      target = predicted + (Math.random() - 0.5) * 26; // aim error
    } else {
      target = H / 2;
    }
    const diff = target - st.p1;
    if (Math.abs(diff) < 10) return 0;
    return clamp(diff / 40, -1, 1);
  }

  // ---- Update -----------------------------------------------------------
  function update(dt: number): void {
    if (shake > 0) shake = Math.max(0, shake - dt * 60);

    if (st.phase === 'ready' || st.phase === 'over' || st.phase === 'lost-peer') {
      return;
    }
    // Pause (Escape) is handled by the window key listener to avoid
    // double-toggling on a single keypress.

    // --- Paddle control ---
    if (online && !isHost) {
      // Guest: send own paddle input, render from snapshots.
      const d = localDir(1); // guest controls right paddle via arrows
      if (d !== lastSentDir) {
        net?.send({ t: 'I', d });
        lastSentDir = d;
      }
      // Local smoothing between snapshots.
      st.p1 = clamp(st.p1 + d * PAD_SPEED * dt, PAD_H / 2, H - PAD_H / 2);
      st.bx += st.bvx * dt;
      st.by += st.bvy * dt;
      pushTrail();
      return;
    }

    // Host / offline authoritative simulation.
    const d0 = localDir(0);
    const prevP0 = st.p0;
    st.p0 = clamp(st.p0 + d0 * PAD_SPEED * dt, PAD_H / 2, H - PAD_H / 2);
    st.p0v = (st.p0 - prevP0) / dt;

    let d1: number;
    if (vsAI) d1 = aiDir();
    else if (online) d1 = guestDir;
    else d1 = localDir(1);
    const prevP1 = st.p1;
    st.p1 = clamp(st.p1 + d1 * PAD_SPEED * dt, PAD_H / 2, H - PAD_H / 2);
    st.p1v = (st.p1 - prevP1) / dt;

    if (st.phase === 'serving') {
      st.serveTimer -= dt;
      if (st.serveTimer <= 0) {
        serve(st.serveDir);
        shell.audio.blip(660);
      }
    } else if (st.phase === 'play') {
      stepBall(dt);
      pushTrail();
    }

    if (online) {
      snapAccum += dt;
      if (snapAccum >= 1 / 30) {
        snapAccum = 0;
        sendSnapshot();
      }
    }
  }

  function pushTrail(): void {
    trail.push({ x: st.bx, y: st.by });
    if (trail.length > 12) trail.shift();
  }

  // ---- Render -----------------------------------------------------------
  function render(): void {
    const g = shell.ctx;
    g.save();
    if (shake > 0) {
      g.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
    }

    // Center dashed line
    g.strokeStyle = 'rgba(255,255,255,0.12)';
    g.lineWidth = 4;
    g.setLineDash([12, 16]);
    g.beginPath();
    g.moveTo(W / 2, 0);
    g.lineTo(W / 2, H);
    g.stroke();
    g.setLineDash([]);

    // Ball trail
    for (let i = 0; i < trail.length; i++) {
      const t = i / trail.length;
      g.globalAlpha = t * 0.5;
      g.fillStyle = '#bfefff';
      circle(g, trail[i].x, trail[i].y, BALL_R * t);
      g.fill();
    }
    g.globalAlpha = 1;

    // Paddles
    withGlow(g, '#6ee7ff', 18, () => {
      g.fillStyle = '#6ee7ff';
      roundRect(g, PAD_MARGIN, st.p0 - PAD_H / 2, PAD_W, PAD_H, 7);
      g.fill();
    });
    withGlow(g, '#f472b6', 18, () => {
      g.fillStyle = '#f472b6';
      roundRect(g, W - PAD_MARGIN - PAD_W, st.p1 - PAD_H / 2, PAD_W, PAD_H, 7);
      g.fill();
    });

    // Ball
    if (st.phase !== 'serving' && st.phase !== 'ready') {
      withGlow(g, '#ffffff', 22, () => {
        g.fillStyle = '#ffffff';
        circle(g, st.bx, st.by, BALL_R);
        g.fill();
      });
    }

    // Scores
    g.fillStyle = 'rgba(255,255,255,0.9)';
    g.font = '700 64px "Space Grotesk", system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'top';
    g.globalAlpha = 0.85;
    g.fillText(String(st.s0), W / 2 - 70, 26);
    g.fillText(String(st.s1), W / 2 + 70, 26);
    g.globalAlpha = 1;

    if (st.phase === 'serving') {
      g.fillStyle = 'rgba(255,255,255,0.8)';
      g.font = '600 28px "Space Grotesk", system-ui, sans-serif';
      g.fillText(Math.ceil(st.serveTimer).toString(), W / 2, H / 2 - 60);
    }

    g.restore();
  }

  // ---- Overlays ---------------------------------------------------------
  function subtitleFor(): string {
    if (vsAI) return 'You (left) vs. CPU — first to 7 wins.';
    if (online) return isHost ? 'You are the blue paddle (W / S).' : 'You are the pink paddle (↑ / ↓).';
    return 'Blue: W / S   ·   Pink: ↑ / ↓';
  }

  function showStart(): void {
    overlay.panel({
      title: 'Neon Pong',
      subtitle: subtitleFor(),
      lines: online ? ['Rally speeds up on every hit.'] : ['Rally speeds up on every hit. Esc to pause.'],
      buttons: [
        {
          label: 'Serve',
          primary: true,
          key: 'Enter',
          onClick: () => {
            overlay.hide();
            shell.audio.resume();
            beginServe(st.serveDir);
          },
        },
      ],
    });
  }

  function showOver(): void {
    const hostWon = st.s0 > st.s1;
    let title: string;
    if (vsAI) title = hostWon ? 'You win! 🎉' : 'CPU wins';
    else if (online) title = hostWon === isHost ? 'You win! 🎉' : 'You lose';
    else title = hostWon ? 'Blue wins! 🎉' : 'Pink wins! 🎉';
    overlay.panel({
      title,
      subtitle: `${st.s0} — ${st.s1}`,
      buttons: [
        ...(isHost
          ? [
              {
                label: 'Rematch',
                primary: true,
                key: 'Enter',
                onClick: () => {
                  st.s0 = 0;
                  st.s1 = 0;
                  overlay.hide();
                  beginServe(Math.random() < 0.5 ? 1 : -1);
                },
              },
            ]
          : []),
        { label: 'Exit', onClick: () => ctx.exit() },
      ],
    });
  }

  function showLostPeer(): void {
    overlay.panel({
      title: 'Opponent left',
      subtitle: 'The other player disconnected.',
      buttons: [{ label: 'Exit', primary: true, onClick: () => ctx.exit() }],
    });
  }

  let paused = false;
  function togglePause(): void {
    paused = !paused;
    shell.setPaused(paused);
    if (paused) {
      overlay.panel({
        title: 'Paused',
        buttons: [
          {
            label: 'Resume',
            primary: true,
            key: 'Esc',
            onClick: () => {
              overlay.hide();
              paused = false;
              shell.setPaused(false);
            },
          },
          { label: 'Exit', onClick: () => ctx.exit() },
        ],
      });
    } else {
      overlay.hide();
    }
  }

  // Keyboard shortcuts that should work while overlays are up.
  function onKey(e: KeyboardEvent): void {
    if (e.code === 'Enter' || e.code === 'Space') {
      if (st.phase === 'ready') {
        overlay.hide();
        shell.audio.resume();
        beginServe(st.serveDir);
      } else if (st.phase === 'over' && isHost) {
        st.s0 = 0;
        st.s1 = 0;
        overlay.hide();
        beginServe(Math.random() < 0.5 ? 1 : -1);
      }
    }
    if (e.code === 'Escape' && !online && (st.phase === 'play' || st.phase === 'serving')) {
      togglePause();
    }
  }
  window.addEventListener('keydown', onKey);

  shell.onUpdate(update);
  shell.onRender(render);
  shell.start();

  if (!online || isHost) showStart();
  else {
    // Guest waits for the host's first snapshot.
    overlay.panel({ title: 'Connected', subtitle: 'Waiting for host to serve…', dim: true });
    const off = net!.onMessage((d) => {
      if ((d as { t?: string }).t === 'S') {
        overlay.hide();
        off();
      }
    });
  }

  return {
    destroy() {
      window.removeEventListener('keydown', onKey);
      offMsg?.();
      offPres?.();
      shell.destroy();
    },
    pause() {
      shell.setPaused(true);
    },
    resume() {
      if (!paused) shell.setPaused(false);
    },
  };
}

function round(n: number): number {
  return Math.round(n * 10) / 10;
}
