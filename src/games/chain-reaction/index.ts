/**
 * Chain Reaction — a game of territory, overload, and cascading detonations.
 *
 * Drop an orb into an empty cell or one you already own. When a cell holds as
 * many orbs as it has orthogonal neighbours it becomes unstable and ERUPTS,
 * flinging one orb into each neighbour and flipping every one it touches to
 * your colour. Those neighbours can overload in turn — one placement can ripple
 * across the whole board. Wipe every enemy orb away to win.
 *
 * Modes: solo (vs a look-ahead AI), local hot-seat, and turn-based online.
 * The cascade is resolved deterministically (the animation is purely cosmetic),
 * so networked peers stay perfectly in sync from identical move messages.
 */
import type { GameContext, GameHandle, NetChannel } from '@/engine/types';
import { GameShell } from '@/games/common';
import { circle, roundRect, withGlow, clamp, lerp, TAU } from '@/engine';

// --- Layout (design coordinates) -----------------------------------------
const W = 540;
const H = 660;
const HUD_H = 64;
const COLS = 6;
const ROWS = 8;
const N = COLS * ROWS;
const CELL = 72;
const GRID_W = COLS * CELL; // 432
const GRID_H = ROWS * CELL; // 576
const OX = (W - GRID_W) / 2; // 54
const OY = HUD_H + (H - HUD_H - GRID_H) / 2; // 74

// --- Palette --------------------------------------------------------------
const PC = ['#f97316', '#8b5cf6'] as const; // player fill: orange / violet
const PC_SOFT = ['#fdba74', '#c4b5fd'] as const;
const FRAME = '#2a3550';
const FONT = '"Space Grotesk", system-ui, sans-serif';

// --- Timing ---------------------------------------------------------------
const STEP_DELAY = 0.09; // seconds between cascade generations
const FLY_DUR = 0.12; // travel time of a flung orb
const AI_DELAY = 0.35;
const POP_SPEED = 8; // ease speed of the per-cell scale-in
const FLASH_RATE = 4;
const MAX_GEN = 300; // hard safety cap on cascade generations

type Phase = 'menu' | 'play' | 'over';
type NetMsg = { t?: string; r?: number; c?: number };

interface Flyer {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  t: number;
  color: string;
}

export default function createChainReaction(ctx: GameContext): GameHandle {
  const shell = new GameShell(ctx.root, {
    design: { width: W, height: H },
    background: '#070a12',
    preventKeys: ['Enter'],
  });
  const { overlay, particles } = shell;

  const solo = ctx.mode === 'solo';
  const online = ctx.mode === 'online-host' || ctx.mode === 'online-guest';
  const isHost = ctx.mode !== 'online-guest';
  const net: NetChannel | null = ctx.net ?? null;
  const seat = net?.playerIndex ?? 0; // local player's colour in online play

  // --- Static per-cell geometry -----------------------------------------
  const crit = new Int8Array(N); // critical mass = neighbour count (2/3/4)
  const neighbors: number[][] = [];
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const idx = r * COLS + c;
      const nb: number[] = [];
      if (r > 0) nb.push((r - 1) * COLS + c);
      if (r < ROWS - 1) nb.push((r + 1) * COLS + c);
      if (c > 0) nb.push(r * COLS + (c - 1));
      if (c < COLS - 1) nb.push(r * COLS + (c + 1));
      neighbors[idx] = nb;
      crit[idx] = nb.length;
    }
  }

  // --- Board + run state -------------------------------------------------
  const count = new Int8Array(N); // orbs in each cell
  const owner = new Int8Array(N); // -1 empty · 0 orange · 1 violet
  owner.fill(-1);
  const pop = new Float32Array(N); // 0→1 scale-in when a cell's orbs change
  pop.fill(1);
  const flash = new Float32Array(N); // 1→0 detonation flash

  let flyers: Flyer[] = [];
  const remoteQueue: { r: number; c: number }[] = [];

  let phase: Phase = 'menu';
  let currentPlayer = 0;
  let moveCount = 0;
  let winner = -1;

  let animating = false;
  let stepTimer = 0;
  let gen = 0; // generation counter within the active cascade
  let aiPending = false;
  let aiTimer = 0;
  let hoverIdx = -1;
  let shake = 0;
  let time = 0;

  // --- Geometry helpers --------------------------------------------------
  function cellCenter(idx: number): { x: number; y: number } {
    const r = (idx / COLS) | 0;
    const c = idx % COLS;
    return { x: OX + c * CELL + CELL / 2, y: OY + r * CELL + CELL / 2 };
  }
  function hitIdx(x: number, y: number): number {
    if (x < OX || y < OY || x >= OX + GRID_W || y >= OY + GRID_H) return -1;
    const c = ((x - OX) / CELL) | 0;
    const r = ((y - OY) / CELL) | 0;
    if (c < 0 || c >= COLS || r < 0 || r >= ROWS) return -1;
    return r * COLS + c;
  }
  function legalFor(idx: number, p: number): boolean {
    return owner[idx] < 0 || owner[idx] === p;
  }
  function isLocalTurn(): boolean {
    if (solo) return currentPlayer === 0;
    if (online) return currentPlayer === seat;
    return true; // local hot-seat: whoever's turn it is uses the device
  }
  function orbTotal(p: number): number {
    let n = 0;
    for (let i = 0; i < N; i++) if (owner[i] === p) n += count[i];
    return n;
  }

  // --- Move + cascade (authoritative, animation-independent) -------------
  // Placing is applied immediately; the cascade then resolves one generation
  // per STEP_DELAY. The FINAL board is a pure function of (r,c) + whose turn it
  // is, so host and guest converge from the same move message.
  function applyMove(r: number, c: number): void {
    if (phase === 'over') return;
    const idx = r * COLS + c;
    if (idx < 0 || idx >= N) return;
    if (animating) {
      remoteQueue.push({ r, c });
      return;
    }
    const p = currentPlayer;
    if (!legalFor(idx, p)) return; // never land on an opponent-owned cell

    count[idx] += 1;
    owner[idx] = p;
    pop[idx] = 0;
    moveCount++;

    const cc = cellCenter(idx);
    particles.emit(cc.x, cc.y, { count: 8, speed: 90, size: 2.5, life: 0.35, color: [PC[p], '#ffffff'] });
    shell.audio.blip(p === 0 ? 600 : 460);
    shake = Math.min(6, shake + 2);

    if (count[idx] >= crit[idx]) {
      animating = true;
      stepTimer = STEP_DELAY;
      gen = 0;
    } else {
      finalize();
    }
  }

  function commitMove(r: number, c: number): void {
    applyMove(r, c);
    if (online) net?.send({ t: 'move', r, c });
  }

  /** True once only one colour has orbs left (and both players have moved). */
  function soleSurvivor(): number {
    let seen = -2;
    let multi = false;
    for (let i = 0; i < N; i++) {
      if (owner[i] < 0) continue;
      if (seen === -2) seen = owner[i];
      else if (seen !== owner[i]) {
        multi = true;
        break;
      }
    }
    return !multi && seen >= 0 && moveCount >= 2 ? seen : -1;
  }

  /** Advance one cascade generation. Returns false when the board is stable. */
  function processWave(): boolean {
    if (gen >= MAX_GEN) return false;
    if (soleSurvivor() >= 0) return false; // a takeover has completed — stop

    const exploders: number[] = [];
    for (let i = 0; i < N; i++) if (owner[i] >= 0 && count[i] >= crit[i]) exploders.push(i);
    if (!exploders.length) return false;

    const p = currentPlayer;
    gen++;
    for (const i of exploders) {
      count[i] -= crit[i];
      flash[i] = 1;
      const a = cellCenter(i);
      particles.emit(a.x, a.y, {
        count: 10,
        speed: 170,
        size: 3,
        life: 0.45,
        color: [PC[p], PC_SOFT[p], '#ffffff'],
      });
      for (const nb of neighbors[i]) {
        count[nb] += 1;
        owner[nb] = p;
        pop[nb] = 0;
        const b = cellCenter(nb);
        flyers.push({ x0: a.x, y0: a.y, x1: b.x, y1: b.y, t: 0, color: PC[p] });
      }
      if (count[i] <= 0) {
        count[i] = 0;
        owner[i] = -1;
      } else {
        owner[i] = p;
        pop[i] = 0;
      }
    }

    const freq = 300 + Math.min(12, gen) * 70;
    shell.audio.tone({ freq, toFreq: freq * 1.4, duration: 0.09, type: 'square', volume: 0.18 });
    if (exploders.length >= 3) shell.audio.explosion();
    shake = clamp(shake + 2 + exploders.length * 1.1, 0, 18);
    return true;
  }

  /** Resolve the turn once the board is stable: check for a win or hand over. */
  function finalize(): void {
    const w = soleSurvivor();
    if (w >= 0) {
      declareWinner(w);
      return;
    }
    currentPlayer = 1 - currentPlayer;
    if (solo && currentPlayer === 1) {
      aiPending = true;
      aiTimer = AI_DELAY;
    }
  }

  function declareWinner(w: number): void {
    winner = w;
    phase = 'over';
    const cx = OX + GRID_W / 2;
    const cy = OY + GRID_H / 2;
    particles.emit(cx, cy, {
      count: 72,
      speed: 320,
      speedVar: 150,
      size: 4,
      life: 1,
      color: [PC[w], PC_SOFT[w], '#ffffff'],
    });
    shell.audio.win();
    shake = clamp(shake + 14, 0, 22);
    if (solo) ctx.reportScore?.(orbTotal(0));
    showOver();
  }

  // --- AI: simulate every legal move, score the resulting board ----------
  function simulate(cnt: Int8Array, own: Int8Array, idx: number, p: number): { c: Int8Array; o: Int8Array } {
    const c = cnt.slice();
    const o = own.slice();
    c[idx] += 1;
    o[idx] = p;
    let guard = 0;
    while (guard++ < MAX_GEN) {
      if (singleOwner(o)) break;
      const ex: number[] = [];
      for (let i = 0; i < N; i++) if (o[i] >= 0 && c[i] >= crit[i]) ex.push(i);
      if (!ex.length) break;
      for (const i of ex) {
        c[i] -= crit[i];
        for (const nb of neighbors[i]) {
          c[nb] += 1;
          o[nb] = p;
        }
        if (c[i] <= 0) {
          c[i] = 0;
          o[i] = -1;
        } else o[i] = p;
      }
    }
    return { c, o };
  }

  function singleOwner(o: Int8Array): boolean {
    let seen = -2;
    for (let i = 0; i < N; i++) {
      if (o[i] < 0) continue;
      if (seen === -2) seen = o[i];
      else if (seen !== o[i]) return false;
    }
    return seen >= 0;
  }

  function scorePos(c: Int8Array, o: Int8Array, me: number): number {
    const opp = 1 - me;
    let myO = 0;
    let oppO = 0;
    let myCells = 0;
    let oppCells = 0;
    let pos = 0; // corner/edge stability (low critical mass = sturdier)
    let threat = 0; // my near-critical cells menacing an enemy
    let danger = 0; // enemy poised to detonate into my near-critical cells
    for (let i = 0; i < N; i++) {
      const ow = o[i];
      if (ow < 0) continue;
      const cnt = c[i];
      const stab = 5 - crit[i];
      if (ow === me) {
        myO += cnt;
        myCells++;
        pos += stab;
        if (cnt === crit[i] - 1) {
          for (const nb of neighbors[i]) {
            if (o[nb] === opp) {
              threat += 1 + (5 - crit[nb]) * 0.4;
              if (c[nb] === crit[nb] - 1) danger += 2.2;
            }
          }
        }
      } else {
        oppO += cnt;
        oppCells++;
        pos -= stab;
      }
    }
    if (oppO === 0 && myO > 0) return 1e6;
    if (myO === 0 && oppO > 0) return -1e6;
    return (myO - oppO) + (myCells - oppCells) * 0.6 + pos * 0.7 + threat * 0.9 - danger * 1.3;
  }

  function chooseAIMove(): { r: number; c: number } | null {
    const me = 1;
    const opp = 0;
    const moves: number[] = [];
    for (let i = 0; i < N; i++) if (legalFor(i, me)) moves.push(i);
    if (!moves.length) return null;

    let best = -Infinity;
    let bestIdx = moves[0];
    for (const idx of moves) {
      const s1 = simulate(count, owner, idx, me);
      let oppO = 0;
      for (let i = 0; i < N; i++) if (s1.o[i] === opp) oppO += s1.c[i];
      if (oppO === 0) return { r: (idx / COLS) | 0, c: idx % COLS }; // instant wipe

      // Opponent replies with the move that hurts us most (2-ply minimax).
      const oppMoves: number[] = [];
      for (let i = 0; i < N; i++) if (s1.o[i] < 0 || s1.o[i] === opp) oppMoves.push(i);
      let val: number;
      if (!oppMoves.length) {
        val = scorePos(s1.c, s1.o, me);
      } else {
        let worst = Infinity;
        for (const oi of oppMoves) {
          const s2 = simulate(s1.c, s1.o, oi, opp);
          const v = scorePos(s2.c, s2.o, me);
          if (v < worst) worst = v;
        }
        val = worst;
      }
      val += Math.random() * 0.6; // tie-break variety
      if (val > best) {
        best = val;
        bestIdx = idx;
      }
    }
    return { r: (bestIdx / COLS) | 0, c: bestIdx % COLS };
  }

  function doAIMove(): void {
    if (phase !== 'play' || animating || currentPlayer !== 1) return;
    const mv = chooseAIMove();
    if (mv) applyMove(mv.r, mv.c);
  }

  // --- Update ------------------------------------------------------------
  function update(dt: number): void {
    time += dt;
    for (let i = 0; i < N; i++) {
      if (pop[i] < 1) pop[i] = Math.min(1, pop[i] + dt * POP_SPEED);
      if (flash[i] > 0) flash[i] = Math.max(0, flash[i] - dt * FLASH_RATE);
    }
    for (const f of flyers) f.t += dt;
    if (flyers.length) flyers = flyers.filter((f) => f.t < FLY_DUR);
    if (shake > 0) shake = Math.max(0, shake - dt * 40);

    if (animating) {
      stepTimer -= dt;
      if (stepTimer <= 0) {
        stepTimer = STEP_DELAY;
        if (!processWave()) {
          animating = false;
          finalize();
        }
      }
      return;
    }

    if (phase === 'play' && solo && currentPlayer === 1 && aiPending) {
      aiTimer -= dt;
      if (aiTimer <= 0) {
        aiPending = false;
        doAIMove();
      }
    }

    if (remoteQueue.length) {
      const m = remoteQueue.shift();
      if (m) applyMove(m.r, m.c);
    }
  }

  // --- Rendering ---------------------------------------------------------
  function drawOrb(g: CanvasRenderingContext2D, x: number, y: number, r: number, color: string): void {
    withGlow(g, color, r * 1.5, () => {
      const grd = g.createRadialGradient(x - r * 0.3, y - r * 0.3, r * 0.15, x, y, r);
      grd.addColorStop(0, '#ffffff');
      grd.addColorStop(0.45, color);
      grd.addColorStop(1, color);
      g.fillStyle = grd;
      circle(g, x, y, r);
      g.fill();
    });
  }

  function drawCellOrbs(g: CanvasRenderingContext2D, i: number): void {
    const ow = owner[i];
    if (ow < 0 || count[i] <= 0) return;
    const { x, y } = cellCenter(i);
    const cr = crit[i];
    const cnt = count[i];
    const hot = cnt >= cr - 1; // one shy of erupting → jitter + pulse
    const col = PC[ow];

    if (flash[i] > 0) {
      const f = flash[i];
      g.save();
      g.globalAlpha = f * 0.85;
      g.strokeStyle = '#ffffff';
      g.lineWidth = 1 + 3 * f;
      g.beginPath();
      g.arc(x, y, CELL * 0.16 + (1 - f) * CELL * 0.34, 0, TAU);
      g.stroke();
      g.restore();
    }

    const e = clamp(pop[i], 0, 1);
    const ease = 1 - (1 - e) * (1 - e);
    const scale = 0.6 + 0.4 * ease;
    const n = Math.min(cnt, 4);
    const orbR = CELL * 0.12 * scale;
    const clR = n === 1 ? 0 : CELL * 0.16;
    let spin = time * 0.8 + i * 0.9;
    let pulse = 1;
    if (hot) {
      pulse = 1 + 0.14 * Math.sin(time * 10 + i);
      spin += time * 1.4;
      g.save();
      g.globalAlpha = 0.22 + 0.2 * (0.5 + 0.5 * Math.sin(time * 10 + i));
      g.strokeStyle = PC_SOFT[ow];
      g.lineWidth = 2;
      g.beginPath();
      g.arc(x, y, CELL * 0.4, 0, TAU);
      g.stroke();
      g.restore();
    }
    for (let k = 0; k < n; k++) {
      const a = spin + (k * TAU) / n;
      let ox = Math.cos(a) * clR;
      let oy = Math.sin(a) * clR;
      if (hot) {
        ox += Math.sin(time * 18 + k) * 1.2;
        oy += Math.cos(time * 17 + k) * 1.2;
      }
      drawOrb(g, x + ox, y + oy, orbR * pulse, col);
    }
  }

  function drawGrid(g: CanvasRenderingContext2D): void {
    g.fillStyle = 'rgba(148,180,255,0.03)';
    roundRect(g, OX - 10, OY - 10, GRID_W + 20, GRID_H + 20, 16);
    g.fill();

    // Territory tint behind the orbs.
    for (let i = 0; i < N; i++) {
      if (owner[i] < 0 || count[i] <= 0) continue;
      const { x, y } = cellCenter(i);
      g.save();
      g.globalAlpha = 0.07;
      g.fillStyle = PC[owner[i]];
      roundRect(g, x - CELL / 2 + 3, y - CELL / 2 + 3, CELL - 6, CELL - 6, 10);
      g.fill();
      g.restore();
    }

    g.strokeStyle = 'rgba(148,163,184,0.10)';
    g.lineWidth = 1;
    g.beginPath();
    for (let c = 1; c < COLS; c++) {
      const x = OX + c * CELL;
      g.moveTo(x, OY);
      g.lineTo(x, OY + GRID_H);
    }
    for (let r = 1; r < ROWS; r++) {
      const y = OY + r * CELL;
      g.moveTo(OX, y);
      g.lineTo(OX + GRID_W, y);
    }
    g.stroke();

    const fc = phase === 'over' && winner >= 0 ? PC[winner] : FRAME;
    withGlow(g, fc, phase === 'over' ? 14 : 6, () => {
      g.strokeStyle = fc;
      g.lineWidth = 2.5;
      roundRect(g, OX, OY, GRID_W, GRID_H, 14);
      g.stroke();
    });
  }

  function drawHover(g: CanvasRenderingContext2D): void {
    if (hoverIdx < 0 || phase !== 'play' || animating || !isLocalTurn()) return;
    const { x, y } = cellCenter(hoverIdx);
    const col = PC[currentPlayer];
    g.save();
    g.globalAlpha = 0.12 + 0.06 * (0.5 + 0.5 * Math.sin(time * 5));
    g.fillStyle = col;
    roundRect(g, x - CELL / 2 + 2, y - CELL / 2 + 2, CELL - 4, CELL - 4, 10);
    g.fill();
    g.globalAlpha = 0.5;
    g.strokeStyle = col;
    g.lineWidth = 2;
    roundRect(g, x - CELL / 2 + 2, y - CELL / 2 + 2, CELL - 4, CELL - 4, 10);
    g.stroke();
    g.restore();
  }

  function drawFlyers(g: CanvasRenderingContext2D): void {
    for (const f of flyers) {
      const t = clamp(f.t / FLY_DUR, 0, 1);
      const x = lerp(f.x0, f.x1, t);
      const y = lerp(f.y0, f.y1, t);
      g.globalAlpha = 1 - t * 0.3;
      drawOrb(g, x, y, CELL * 0.09, f.color);
    }
    g.globalAlpha = 1;
  }

  function drawPip(
    g: CanvasRenderingContext2D,
    x: number,
    cy: number,
    color: string,
    val: number,
    right: boolean,
  ): void {
    const r = 6;
    const dotX = right ? x - r : x + r;
    withGlow(g, color, 8, () => {
      g.fillStyle = color;
      circle(g, dotX, cy, r);
      g.fill();
    });
    g.font = `700 18px ${FONT}`;
    g.textBaseline = 'middle';
    g.fillStyle = '#e5e7eb';
    g.textAlign = right ? 'right' : 'left';
    g.fillText(String(val), right ? x - r * 2 - 8 : x + r * 2 + 8, cy);
  }

  function turnText(): { text: string; color: string } {
    if (phase === 'over') {
      if (winner < 0) return { text: 'Draw', color: '#cbd5e1' };
      let text: string;
      if (solo) text = winner === 0 ? 'You win!' : 'CPU wins';
      else if (online) text = winner === seat ? 'You win!' : 'You lost';
      else text = winner === 0 ? 'Orange wins!' : 'Violet wins!';
      return { text, color: PC[winner] };
    }
    let text: string;
    if (solo) text = currentPlayer === 0 ? 'Your move' : 'CPU thinking…';
    else if (online) text = currentPlayer === seat ? 'Your turn' : "Opponent's turn";
    else text = currentPlayer === 0 ? 'Orange to move' : 'Violet to move';
    return { text, color: PC[currentPlayer] };
  }

  function drawHeader(g: CanvasRenderingContext2D): void {
    const cy = HUD_H / 2;
    drawPip(g, 22, cy, PC[0], orbTotal(0), false);
    drawPip(g, W - 22, cy, PC[1], orbTotal(1), true);

    const info = turnText();
    g.font = `600 22px ${FONT}`;
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    const tw = g.measureText(info.text).width;
    const dotR = 7;
    const gap = 14;
    const sx = (W - (dotR * 2 + gap + tw)) / 2;
    withGlow(g, info.color, 10, () => {
      g.fillStyle = info.color;
      circle(g, sx + dotR, cy, dotR);
      g.fill();
    });
    g.fillStyle = info.color;
    g.fillText(info.text, sx + dotR * 2 + gap, cy);

    g.strokeStyle = 'rgba(148,163,184,0.12)';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(0, HUD_H);
    g.lineTo(W, HUD_H);
    g.stroke();
  }

  function render(): void {
    const g = shell.ctx;
    drawHeader(g); // steady — drawn outside the shake transform
    g.save();
    if (shake > 0) g.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
    drawGrid(g);
    drawHover(g);
    for (let i = 0; i < N; i++) drawCellOrbs(g, i);
    drawFlyers(g);
    g.restore();
  }

  // --- Match lifecycle ---------------------------------------------------
  function resetBoard(): void {
    count.fill(0);
    owner.fill(-1);
    pop.fill(1);
    flash.fill(0);
    flyers = [];
    remoteQueue.length = 0;
    currentPlayer = 0;
    moveCount = 0;
    winner = -1;
    animating = false;
    aiPending = false;
    aiTimer = 0;
    stepTimer = 0;
    gen = 0;
    shake = 0;
    hoverIdx = -1;
    particles.clear();
  }

  function newGame(): void {
    resetBoard();
    overlay.hide();
    phase = 'play';
    shell.audio.resume();
  }

  function doRematch(): void {
    resetBoard();
    overlay.hide();
    phase = 'play';
    net?.send({ t: 'reset' });
  }

  function showStart(): void {
    overlay.panel({
      title: 'Chain Reaction',
      subtitle: solo ? 'You are Orange. Overload cells to erupt.' : 'Hot-seat duel — Orange vs Violet.',
      lines: [
        'Tap an empty cell or one of your own to add an orb.',
        'Fill a cell past its limit and it bursts into its neighbours — flipping them to you and chaining onward.',
        'Wipe every enemy orb off the board to win · Esc restarts.',
      ],
      buttons: [{ label: 'Play', primary: true, key: 'Enter', onClick: newGame }],
    });
  }

  function showOver(): void {
    let title: string;
    if (winner < 0) title = 'Draw';
    else if (solo) title = winner === 0 ? 'You win! 🎉' : 'CPU wins';
    else if (online) title = winner === seat ? 'You win! 🎉' : 'You lost';
    else title = winner === 0 ? 'Orange wins! 🎉' : 'Violet wins! 🎉';

    const buttons: { label: string; onClick: () => void; primary?: boolean; key?: string }[] = [];
    if (online) {
      if (isHost) buttons.push({ label: 'Rematch', primary: true, key: 'Enter', onClick: doRematch });
      buttons.push({ label: 'Exit', onClick: () => ctx.exit() });
    } else {
      buttons.push({ label: 'Play again', primary: true, key: 'Enter', onClick: newGame });
      buttons.push({ label: 'Exit', onClick: () => ctx.exit() });
    }
    overlay.panel({
      title,
      subtitle: `Orbs  ${orbTotal(0)} — ${orbTotal(1)}`,
      lines: online && !isHost ? ['Waiting for host…'] : undefined,
      buttons,
    });
  }

  // --- Input -------------------------------------------------------------
  function onDown(e: PointerEvent): void {
    if (phase !== 'play' || animating || !isLocalTurn()) return;
    shell.audio.resume();
    const { x, y } = shell.surface.toLocal(e);
    const idx = hitIdx(x, y);
    if (idx < 0) return;
    if (!legalFor(idx, currentPlayer)) {
      shell.audio.blip(180);
      overlay.toast(currentPlayer === 0 ? 'Place on empty or orange cells' : 'Place on empty or violet cells');
      return;
    }
    commitMove((idx / COLS) | 0, idx % COLS);
  }

  function onMove(e: PointerEvent): void {
    if (phase !== 'play' || animating || !isLocalTurn()) {
      hoverIdx = -1;
      return;
    }
    const { x, y } = shell.surface.toLocal(e);
    const idx = hitIdx(x, y);
    hoverIdx = idx >= 0 && legalFor(idx, currentPlayer) ? idx : -1;
  }

  function onLeave(): void {
    hoverIdx = -1;
  }

  function onKey(e: KeyboardEvent): void {
    if (e.code === 'Escape') {
      e.preventDefault();
      if (!online && phase !== 'menu') newGame(); // unilateral reset would desync online
      return;
    }
    if ((e.code === 'Enter' || e.code === 'Space') && phase !== 'play') {
      e.preventDefault();
      if (!online) newGame();
      else if (isHost && phase === 'over') doRematch();
    }
  }

  // --- Networking --------------------------------------------------------
  let offMsg: (() => void) | undefined;
  let offPres: (() => void) | undefined;
  if (net) {
    offMsg = net.onMessage((data) => {
      const m = data as NetMsg;
      if (m.t === 'move') {
        if (phase === 'over' || currentPlayer === seat) return; // only accept the opponent's turn
        if (typeof m.r !== 'number' || typeof m.c !== 'number') return;
        if (animating) remoteQueue.push({ r: m.r, c: m.c });
        else applyMove(m.r, m.c);
      } else if (m.t === 'reset') {
        resetBoard();
        overlay.hide();
        phase = 'play';
      }
    });
    offPres = net.onPresence((peerCount) => {
      if (peerCount < 2 && phase !== 'over') {
        phase = 'over';
        overlay.panel({
          title: 'Opponent left',
          subtitle: 'The other player disconnected.',
          buttons: [{ label: 'Exit', primary: true, onClick: () => ctx.exit() }],
        });
      }
    });
  }

  // --- Boot --------------------------------------------------------------
  const canvas = shell.surface.canvas;
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerleave', onLeave);
  window.addEventListener('keydown', onKey);

  shell.onUpdate(update);
  shell.onRender(render);
  shell.start();

  if (online) {
    resetBoard();
    phase = 'play';
    overlay.toast(seat === 0 ? 'You are Orange — you move first' : 'You are Violet — opponent moves first', 2200);
  } else {
    showStart();
  }

  return {
    destroy() {
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerleave', onLeave);
      window.removeEventListener('keydown', onKey);
      offMsg?.();
      offPres?.();
      shell.destroy();
    },
  };
}
