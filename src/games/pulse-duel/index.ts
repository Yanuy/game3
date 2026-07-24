/**
 * Pulse Duel — an original recoil-only arena duel.
 *
 * The twist: neither puck has engines or a thrust key. The ONLY way to move is
 * to fire a radial PULSE. The shockwave kicks YOU backward (recoil, opposite
 * your aim arrow) — that is your sole locomotion — and shoves your OPPONENT
 * radially away if they are inside the blast radius. Pucks keep momentum under
 * friction, so you drift and must re-pulse to steer. A glowing hazard border
 * slowly closes in; whoever gets knocked out of the shrinking safe zone falls
 * into the void and loses the round. First to five rounds takes the match.
 *
 * Modes: solo (P1 human vs. AI) and local (P1 vs. P2 on one keyboard).
 */
import type { GameContext, GameHandle } from '@/engine/types';
import { GameShell } from '@/games/common';
import { TAU, clamp, angleDelta, circle, withGlow, roundRect } from '@/engine';

const W = 960;
const H = 600;
const CX = W / 2;
const CY = H / 2;

const PUCK_R = 15;
const FRICTION = 0.6; // exponential velocity decay per second
const MAX_SPEED = 660;
const RECOIL = 300; // self impulse per pulse (your only movement)
const SHOVE = 470; // opponent impulse at point-blank; falls off with distance
const PULSE_RADIUS = 155; // shove reach and shockwave ring size
const MAX_CHARGES = 3;
const REGEN_TIME = 1.15; // seconds to regenerate one charge
const FIRE_CD = 0.3; // minimum seconds between pulses
const AIM_SPEED = 3.6; // aim rotation, rad/s

const WIN_ROUNDS = 5;
const ROUND_BREAK = 1.5; // seconds of freeze between rounds

const MARGIN_START = 46; // safe-zone inset at round start
const MARGIN_MAX = 172; // fully-closed inset
const SHRINK_TIME = 42; // seconds for the walls to fully close
const SHRINK_RATE = (MARGIN_MAX - MARGIN_START) / SHRINK_TIME;

const DANGER = 74; // distance-to-wall that reads as "in danger"

const P1 = '#a855f7'; // violet
const P2 = '#22d3ee'; // cyan
const HAZARD = '#fb2f5b';

interface Puck {
  x: number;
  y: number;
  vx: number;
  vy: number;
  aim: number; // facing of the visible arrow; recoil is opposite this
  charges: number; // whole charges currently available
  regen: number; // progress (s) toward the next charge
  cooldown: number;
  alive: boolean;
  color: string;
}

interface Ring {
  x: number;
  y: number;
  age: number;
  life: number;
  color: string;
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

type Phase = 'ready' | 'play' | 'over';

export default function createPulseDuel(ctx: GameContext): GameHandle {
  const shell = new GameShell(ctx.root, { design: { width: W, height: H }, background: '#05060f' });
  const { keyboard, overlay, particles } = shell;
  const vsAI = ctx.mode === 'solo';

  const pucks: Puck[] = [makePuck(P1), makePuck(P2)];
  let rings: Ring[] = [];
  const scores = [0, 0];
  let phase: Phase = 'ready';
  let roundElapsed = 0; // drives the wall shrink; only advances during live play
  let breakTimer = 0; // > 0 while frozen between rounds
  let roundWinner = -1;
  let shake = 0;
  let time = 0;
  let paused = false;
  let aiReact = 0;

  // Drifting sparks in the void behind the arena, purely for depth.
  const voidSparks = Array.from({ length: 70 }, () => ({
    x: Math.random() * W,
    y: Math.random() * H,
    r: Math.random() * 1.4 + 0.3,
    tw: Math.random() * TAU,
  }));

  // ---- Setup helpers ----------------------------------------------------
  function makePuck(color: string): Puck {
    return { x: 0, y: 0, vx: 0, vy: 0, aim: 0, charges: MAX_CHARGES, regen: 0, cooldown: 0, alive: true, color };
  }

  function resetPuck(p: Puck, x: number, y: number, aim: number): void {
    p.x = x;
    p.y = y;
    p.vx = 0;
    p.vy = 0;
    p.aim = aim;
    p.charges = MAX_CHARGES;
    p.regen = 0;
    p.cooldown = 0;
    p.alive = true;
  }

  function currentMargin(): number {
    return clamp(MARGIN_START + SHRINK_RATE * roundElapsed, MARGIN_START, MARGIN_MAX);
  }

  function safeZone(): Rect {
    const m = currentMargin();
    return { x: m, y: m, w: W - 2 * m, h: H - 2 * m };
  }

  function edgeMargin(x: number, y: number, m: number): number {
    return Math.min(x - m, W - m - x, y - m, H - m - y);
  }

  function label(i: number): string {
    return vsAI ? (i === 0 ? 'You' : 'AI') : `P${i + 1}`;
  }

  // ---- Round / match flow ----------------------------------------------
  function beginRound(): void {
    roundElapsed = 0;
    breakTimer = 0;
    roundWinner = -1;
    rings = [];
    resetPuck(pucks[0], W * 0.26, CY, Math.PI); // arrow points outward → first pulse drives inward
    resetPuck(pucks[1], W * 0.74, CY, 0);
  }

  function newMatch(): void {
    if (phase === 'play') return; // idempotent: ignore duplicate start/rematch triggers
    scores[0] = 0;
    scores[1] = 0;
    shell.audio.resume();
    overlay.hide();
    phase = 'play';
    beginRound();
  }

  // ---- Pulse mechanic ---------------------------------------------------
  function firePulse(p: Puck, idx: number): void {
    if (!p.alive || p.charges < 1 || p.cooldown > 0) return;
    p.charges -= 1;
    p.cooldown = FIRE_CD;

    // Recoil: kicked OPPOSITE the aim arrow. This is the only way to move.
    p.vx -= Math.cos(p.aim) * RECOIL;
    p.vy -= Math.sin(p.aim) * RECOIL;

    // Shove the opponent radially away from the blast, if within reach.
    const opp = pucks[1 - idx];
    if (opp.alive) {
      const dx = opp.x - p.x;
      const dy = opp.y - p.y;
      const d = Math.hypot(dx, dy) || 0.001;
      if (d < PULSE_RADIUS) {
        const falloff = 1 - d / PULSE_RADIUS;
        const mag = SHOVE * (0.3 + 0.7 * falloff);
        opp.vx += (dx / d) * mag;
        opp.vy += (dy / d) * mag;
        shake = Math.min(24, shake + 4 + 6 * falloff);
        shell.audio.tone({ freq: 150, toFreq: 60, duration: 0.14, type: 'triangle', volume: 0.2 });
        particles.emit(opp.x, opp.y, { count: 10, speed: 150, color: [opp.color, '#ffffff'], life: 0.4, size: 3 });
      }
    }

    rings.push({ x: p.x, y: p.y, age: 0, life: 0.42, color: p.color });
    particles.emit(p.x, p.y, { count: 14, speed: 210, color: [p.color, '#ffffff'], life: 0.45, size: 3, spread: TAU });
    shake = Math.min(24, shake + 3);
    pulseSound(idx);
  }

  function pulseSound(idx: number): void {
    const base = idx === 0 ? 300 : 360;
    shell.audio.tone({ freq: base, toFreq: base * 0.34, duration: 0.2, type: 'sawtooth', volume: 0.22 });
    shell.audio.noise({ duration: 0.16, volume: 0.16, cutoff: 1600, sweep: 0.25 });
  }

  function stepPuck(p: Puck, dt: number): void {
    if (!p.alive) return;
    const f = Math.exp(-FRICTION * dt);
    p.vx *= f;
    p.vy *= f;
    const sp = Math.hypot(p.vx, p.vy);
    if (sp > MAX_SPEED) {
      p.vx = (p.vx / sp) * MAX_SPEED;
      p.vy = (p.vy / sp) * MAX_SPEED;
    }
    p.x += p.vx * dt;
    p.y += p.vy * dt;

    if (p.cooldown > 0) p.cooldown -= dt;
    if (p.charges < MAX_CHARGES) {
      p.regen += dt;
      if (p.regen >= REGEN_TIME) {
        p.regen -= REGEN_TIME;
        p.charges += 1;
        shell.audio.tone({ freq: 680, duration: 0.05, type: 'sine', volume: 0.07 });
      }
    }

    if (sp > 150 && Math.random() < 0.5) {
      particles.emit(p.x, p.y, { count: 1, speed: 20, color: p.color, life: 0.3, size: 2.4 });
    }
  }

  function checkBounds(idx: number): void {
    if (breakTimer > 0 || phase !== 'play') return;
    const p = pucks[idx];
    if (!p.alive) return;
    const m = currentMargin();
    if (p.x < m || p.x > W - m || p.y < m || p.y > H - m) eliminate(idx);
  }

  function eliminate(idx: number): void {
    const p = pucks[idx];
    if (!p.alive) return;
    p.alive = false;
    shell.audio.explosion();
    shake = 26;
    particles.emit(p.x, p.y, { count: 40, speed: 300, color: [p.color, '#ffffff'], life: 0.8, size: 3.6 });

    const winner = 1 - idx;
    scores[winner] += 1;
    roundWinner = winner;
    if (scores[winner] >= WIN_ROUNDS) {
      phase = 'over';
      shell.audio.win();
      showOver();
    } else {
      breakTimer = ROUND_BREAK;
      overlay.toast(`${label(winner)} scores!`);
    }
  }

  // ---- AI (solo mode controls P2) --------------------------------------
  function aiControl(dt: number): void {
    const me = pucks[1];
    const foe = pucks[0];
    if (!me.alive) return;
    if (aiReact > 0) aiReact -= dt;

    const m = currentMargin();
    const meMargin = edgeMargin(me.x, me.y, m);
    const foeMargin = edgeMargin(foe.x, foe.y, m);
    const meCenter = Math.hypot(me.x - CX, me.y - CY);
    const foeCenter = Math.hypot(foe.x - CX, foe.y - CY);
    const dToFoe = Math.hypot(foe.x - me.x, foe.y - me.y);
    const speed = Math.hypot(me.vx, me.vy);
    const futMargin = edgeMargin(me.x + me.vx * 0.7, me.y + me.vy * 0.7, m);
    const inDanger = meMargin < DANGER || futMargin < DANGER * 0.8;

    let desiredAim = me.aim;
    let wantFire = false;
    let urgent = false;

    if (inDanger) {
      // Save myself: aim outward so the recoil throws me back toward center.
      const toCenter = Math.atan2(CY - me.y, CX - me.x);
      desiredAim = toCenter + Math.PI;
      wantFire = true;
      urgent = true;
    } else if (foe.alive && dToFoe < PULSE_RADIUS * 0.92 && foeMargin < DANGER * 2.3 && meCenter < foeCenter) {
      // Foe is near a wall and I'm on the inner side: aim at them so my pulse
      // shoves them outward while my recoil carries me safely inward.
      desiredAim = Math.atan2(foe.y - me.y, foe.x - me.x);
      wantFire = true;
    } else {
      // Reposition onto the inner side of the foe to set up a shove.
      const tx = foe.x + (CX - foe.x) * 0.34;
      const ty = foe.y + (CY - foe.y) * 0.34;
      const moveDir = Math.atan2(ty - me.y, tx - me.x);
      desiredAim = moveDir + Math.PI; // recoil toward that target point
      const dTarget = Math.hypot(tx - me.x, ty - me.y);
      wantFire = speed < 110 && dTarget > 46;
    }

    // Aim noise + turn-rate limiting keep the AI human and beatable.
    desiredAim += (Math.random() - 0.5) * (urgent ? 0.12 : 0.34);
    const da = angleDelta(me.aim, desiredAim);
    me.aim += clamp(da, -AIM_SPEED * dt, AIM_SPEED * dt);

    const aligned = Math.abs(angleDelta(me.aim, desiredAim)) < (urgent ? 0.5 : 0.28);
    const hasReserve = urgent || me.charges >= 2 || Math.random() < 0.45; // keep an emergency charge
    if (wantFire && aligned && me.charges >= 1 && me.cooldown <= 0 && aiReact <= 0 && hasReserve) {
      if (Math.random() < (urgent ? 0.96 : 0.82)) {
        firePulse(me, 1);
        aiReact = 0.12 + Math.random() * 0.22;
      }
    }
  }

  // ---- Update -----------------------------------------------------------
  function update(dt: number): void {
    if (shake > 0) shake = Math.max(0, shake - dt * 60);
    if (phase !== 'play') return;

    if (breakTimer > 0) {
      breakTimer -= dt;
      if (breakTimer <= 0) beginRound();
      return;
    }

    roundElapsed += dt;

    // P1 — human in both modes.
    pucks[0].aim += keyboard.axis(['KeyA'], ['KeyD']) * AIM_SPEED * dt;
    if (keyboard.justPressed('KeyW', 'Space')) firePulse(pucks[0], 0);

    // P2 — AI in solo, human in local.
    if (vsAI) {
      aiControl(dt);
    } else {
      pucks[1].aim += keyboard.axis(['ArrowLeft'], ['ArrowRight']) * AIM_SPEED * dt;
      if (keyboard.justPressed('ArrowUp', 'Enter')) firePulse(pucks[1], 1);
    }

    stepPuck(pucks[0], dt);
    stepPuck(pucks[1], dt);
    checkBounds(0);
    checkBounds(1);

    for (const r of rings) r.age += dt;
    rings = rings.filter((r) => r.age < r.life);
  }

  // ---- Render -----------------------------------------------------------
  function render(): void {
    time += 1 / 60;
    const g = shell.ctx;
    const sz = safeZone();

    g.save();
    if (shake > 0.2) g.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);

    for (const s of voidSparks) {
      g.globalAlpha = 0.12 + 0.22 * (0.5 + 0.5 * Math.sin(time * 1.5 + s.tw));
      g.fillStyle = '#5b6bb0';
      g.fillRect(s.x, s.y, s.r, s.r);
    }
    g.globalAlpha = 1;

    drawArena(g, sz);
    for (const r of rings) drawRing(g, r);
    drawPuck(g, pucks[0], sz);
    drawPuck(g, pucks[1], sz);

    if (breakTimer > 0 && roundWinner >= 0) drawBanner(g);

    g.restore();

    drawHud(g);
  }

  function drawArena(g: CanvasRenderingContext2D, sz: Rect): void {
    // Safe floor: gradient + faint grid, clipped to the rounded rect.
    g.save();
    roundRect(g, sz.x, sz.y, sz.w, sz.h, 16);
    g.clip();
    const grad = g.createLinearGradient(0, sz.y, 0, sz.y + sz.h);
    grad.addColorStop(0, '#0c1226');
    grad.addColorStop(1, '#080b1a');
    g.fillStyle = grad;
    g.fillRect(sz.x, sz.y, sz.w, sz.h);
    g.strokeStyle = 'rgba(130,150,230,0.06)';
    g.lineWidth = 1;
    const step = 48;
    for (let x = sz.x + step; x < sz.x + sz.w; x += step) {
      g.beginPath();
      g.moveTo(x, sz.y);
      g.lineTo(x, sz.y + sz.h);
      g.stroke();
    }
    for (let y = sz.y + step; y < sz.y + sz.h; y += step) {
      g.beginPath();
      g.moveTo(sz.x, y);
      g.lineTo(sz.x + sz.w, y);
      g.stroke();
    }
    g.restore();

    // Glowing hazard border — pulses, and thickens/brightens as it closes in.
    const pulse = 0.5 + 0.5 * Math.sin(time * 4);
    const closing = clamp((sz.x - MARGIN_START) / (MARGIN_MAX - MARGIN_START), 0, 1);
    const danger = Math.max(dangerLevel(pucks[0], sz), dangerLevel(pucks[1], sz));
    withGlow(g, HAZARD, 16 + pulse * 12 + danger * 16, () => {
      g.strokeStyle = HAZARD;
      g.lineWidth = 3 + pulse * 2 + closing * 2;
      g.setLineDash([18, 12]);
      g.lineDashOffset = -time * 40;
      roundRect(g, sz.x, sz.y, sz.w, sz.h, 16);
      g.stroke();
      g.setLineDash([]);
    });

    // Inward chevrons on each edge signal the walls are closing.
    g.fillStyle = `rgba(251,47,91,${0.3 + 0.4 * pulse})`;
    drawChevron(g, sz.x + sz.w / 2, sz.y);
    drawChevron(g, sz.x + sz.w / 2, sz.y + sz.h);
    drawChevron(g, sz.x, sz.y + sz.h / 2);
    drawChevron(g, sz.x + sz.w, sz.y + sz.h / 2);
  }

  function drawChevron(g: CanvasRenderingContext2D, x: number, y: number): void {
    const a = Math.atan2(CY - y, CX - x); // point toward arena center
    g.save();
    g.translate(x, y);
    g.rotate(a);
    g.beginPath();
    g.moveTo(11, 0);
    g.lineTo(-4, -7);
    g.lineTo(-4, 7);
    g.closePath();
    g.fill();
    g.restore();
  }

  function drawRing(g: CanvasRenderingContext2D, r: Ring): void {
    const t = r.age / r.life;
    g.globalAlpha = (1 - t) * 0.6;
    withGlow(g, r.color, 14, () => {
      g.strokeStyle = r.color;
      g.lineWidth = (1 - t) * 6 + 1;
      circle(g, r.x, r.y, t * PULSE_RADIUS);
      g.stroke();
    });
    g.globalAlpha = 1;
  }

  function dangerLevel(p: Puck, sz: Rect): number {
    if (!p.alive) return 0;
    const margin = Math.min(p.x - sz.x, sz.x + sz.w - p.x, p.y - sz.y, sz.y + sz.h - p.y);
    return clamp(1 - margin / DANGER, 0, 1);
  }

  function drawPuck(g: CanvasRenderingContext2D, p: Puck, sz: Rect): void {
    if (!p.alive) return;

    const dl = dangerLevel(p, sz);
    if (dl > 0.01) {
      const wob = 0.5 + 0.5 * Math.sin(time * 12);
      g.globalAlpha = dl * (0.4 + 0.4 * wob);
      withGlow(g, HAZARD, 10, () => {
        g.strokeStyle = HAZARD;
        g.lineWidth = 2;
        circle(g, p.x, p.y, PUCK_R + 8 + wob * 4);
        g.stroke();
      });
      g.globalAlpha = 1;
    }

    // Dim marker on the side you'll actually travel (opposite the arrow).
    g.save();
    g.translate(p.x, p.y);
    g.rotate(p.aim + Math.PI);
    g.globalAlpha = 0.26;
    g.fillStyle = p.color;
    g.beginPath();
    g.moveTo(PUCK_R + 4, 0);
    g.lineTo(PUCK_R + 12, -5);
    g.lineTo(PUCK_R + 12, 5);
    g.closePath();
    g.fill();
    g.globalAlpha = 1;
    g.restore();

    // Body.
    withGlow(g, p.color, 18, () => {
      g.fillStyle = p.color;
      circle(g, p.x, p.y, PUCK_R);
      g.fill();
    });
    g.fillStyle = '#05060f';
    circle(g, p.x, p.y, PUCK_R * 0.52);
    g.fill();
    g.fillStyle = p.color;
    circle(g, p.x, p.y, PUCK_R * 0.26);
    g.fill();

    // Aim arrow (the pulse direction; you recoil opposite it).
    g.save();
    g.translate(p.x, p.y);
    g.rotate(p.aim);
    withGlow(g, p.color, 10, () => {
      g.strokeStyle = p.color;
      g.lineWidth = 3;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(PUCK_R * 0.2, 0);
      g.lineTo(PUCK_R + 12, 0);
      g.stroke();
      g.fillStyle = p.color;
      g.beginPath();
      g.moveTo(PUCK_R + 20, 0);
      g.lineTo(PUCK_R + 9, -6);
      g.lineTo(PUCK_R + 9, 6);
      g.closePath();
      g.fill();
    });
    g.restore();
  }

  function drawBanner(g: CanvasRenderingContext2D): void {
    g.globalAlpha = clamp(Math.min(breakTimer, ROUND_BREAK - breakTimer) / 0.3, 0, 1);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const col = roundWinner === 0 ? P1 : P2;
    withGlow(g, col, 20, () => {
      g.fillStyle = col;
      g.font = '800 54px "Space Grotesk", system-ui, sans-serif';
      g.fillText(`${label(roundWinner)} SCORES`.toUpperCase(), CX, CY - 12);
    });
    g.fillStyle = 'rgba(255,255,255,0.7)';
    g.font = '600 20px "Space Grotesk", system-ui, sans-serif';
    g.fillText('Next round…', CX, CY + 34);
    g.globalAlpha = 1;
  }

  // ---- HUD --------------------------------------------------------------
  function drawHud(g: CanvasRenderingContext2D): void {
    drawPlayerHud(g, 0, 28, 'left');
    drawPlayerHud(g, 1, W - 28, 'right');
    g.textAlign = 'center';
    g.textBaseline = 'top';
    g.fillStyle = 'rgba(255,255,255,0.35)';
    g.font = '700 13px "Space Grotesk", system-ui, sans-serif';
    g.fillText(`FIRST TO ${WIN_ROUNDS}`, CX, 26);
  }

  function drawPlayerHud(g: CanvasRenderingContext2D, idx: number, x: number, align: CanvasTextAlign): void {
    const p = pucks[idx];
    const col = idx === 0 ? P1 : P2;

    g.textAlign = align;
    g.textBaseline = 'top';
    g.fillStyle = 'rgba(255,255,255,0.5)';
    g.font = '700 12px "Space Grotesk", system-ui, sans-serif';
    g.fillText(label(idx).toUpperCase(), x, 4);

    withGlow(g, col, 12, () => {
      g.fillStyle = col;
      g.font = '800 44px "Space Grotesk", system-ui, sans-serif';
      g.fillText(String(scores[idx]), x, 18);
    });

    // Charge pips — filled = ready, the next one fills as it regenerates.
    const pipW = 26;
    const pipH = 8;
    const gap = 6;
    const totalW = MAX_CHARGES * pipW + (MAX_CHARGES - 1) * gap;
    const startX = align === 'left' ? x : x - totalW;
    const y = 72;
    for (let i = 0; i < MAX_CHARGES; i++) {
      const px = startX + i * (pipW + gap);
      g.fillStyle = 'rgba(255,255,255,0.08)';
      roundRect(g, px, y, pipW, pipH, 4);
      g.fill();

      let fill = 0;
      if (i < p.charges) fill = 1;
      else if (i === p.charges) fill = clamp(p.regen / REGEN_TIME, 0, 1);

      if (fill >= 1) {
        g.fillStyle = col;
        withGlow(g, col, 8, () => {
          roundRect(g, px, y, pipW, pipH, 4);
          g.fill();
        });
      } else if (fill > 0) {
        g.fillStyle = col;
        roundRect(g, px, y, pipW * fill, pipH, 4);
        g.fill();
      }
    }
  }

  // ---- Overlays ---------------------------------------------------------
  function showStart(): void {
    overlay.panel({
      title: 'Pulse Duel',
      subtitle: 'You have no engines. Fire a pulse and ride the recoil to move — then shove your rival into the void.',
      lines: vsAI
        ? [
            'You are violet. A/D aim · W or Space to pulse.',
            'You recoil OPPOSITE your arrow — aim away from where you want to go.',
            'Blast the cyan AI past the closing hazard walls. First to 5 rounds.',
          ]
        : [
            'P1 (violet): A/D aim · W or Space to pulse.',
            'P2 (cyan): ← / → aim · ↑ or Enter to pulse.',
            'Recoil is OPPOSITE your arrow. Knock your rival into the void. First to 5.',
          ],
      buttons: [{ label: 'Play', primary: true, key: 'Enter', onClick: newMatch }],
    });
  }

  function showOver(): void {
    const w0 = scores[0] > scores[1];
    let title: string;
    if (vsAI) title = w0 ? 'You win! 🎉' : 'You were shoved out';
    else title = w0 ? 'Violet wins! 🎉' : 'Cyan wins! 🎉';
    overlay.panel({
      title,
      subtitle: `${scores[0]} — ${scores[1]}`,
      buttons: [
        { label: 'Rematch', primary: true, key: 'Enter', onClick: newMatch },
        { label: 'Exit', onClick: () => ctx.exit() },
      ],
    });
  }

  function togglePause(): void {
    paused = !paused;
    shell.setPaused(paused);
    if (paused) {
      overlay.panel({
        title: 'Paused',
        buttons: [
          { label: 'Resume', primary: true, key: 'Esc', onClick: resumeFromPause },
          { label: 'Exit', onClick: () => ctx.exit() },
        ],
      });
    } else {
      overlay.hide();
    }
  }

  function resumeFromPause(): void {
    paused = false;
    shell.setPaused(false);
    overlay.hide();
  }

  // ---- Global key handling (start / rematch / pause) --------------------
  function onKey(e: KeyboardEvent): void {
    if ((e.code === 'Enter' || e.code === 'Space') && phase === 'ready') newMatch();
    else if (e.code === 'Escape' && phase === 'play') togglePause();
  }
  window.addEventListener('keydown', onKey);

  shell.onUpdate(update);
  shell.onRender(render);
  shell.start();
  showStart();

  return {
    destroy() {
      window.removeEventListener('keydown', onKey);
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
