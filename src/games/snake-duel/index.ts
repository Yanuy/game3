/**
 * Snake Duel — grid-perfect snake with a competitive twist.
 *
 * Solo is an endless high-score chase with wrap-around walls: eat fruit to
 * grow and speed up, and never bite your own tail. Local is a two-snake fight
 * in a walled arena — force your rival into a wall, their own body or yours to
 * take the round. Green is P1 (WASD), pink is P2 (arrow keys).
 */
import type { GameContext, GameHandle } from '@/engine/types';
import { GameShell, readBest } from '@/games/common';
import { circle, roundRect, withGlow } from '@/engine';

const COLS = 28;
const ROWS = 18;
const CELL = 30;
const W = COLS * CELL; // 840
const H = ROWS * CELL; // 540
const MIDY = ROWS >> 1; // 9
const START_LEN = 4;

const GREEN = '#4ade80';
const PINK = '#f472b6';
const FRUIT_COLOR = '#ffd166';

const TICK_SOLO_START = 0.11;
const TICK_SOLO_MIN = 0.062;
const TICK_SOLO_STEP = 0.004;
const TICK_DUEL = 0.1;
const COUNTDOWN_FROM = 3;
const GAME_ID = 'snake-duel';

interface Cell {
  x: number;
  y: number;
}
interface Keys {
  up: string[];
  down: string[];
  left: string[];
  right: string[];
}
interface Snake {
  cells: Cell[]; // head at index 0
  dir: Cell;
  queue: Cell[]; // buffered turns (max 2)
  color: string;
  score: number; // fruit eaten
  keys: Keys;
}

type Phase = 'start' | 'countdown' | 'play' | 'over';
type Winner = 'draw' | 0 | 1;

const KEYS_SOLO: Keys = {
  up: ['KeyW', 'ArrowUp'],
  down: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
};
const KEYS_WASD: Keys = { up: ['KeyW'], down: ['KeyS'], left: ['KeyA'], right: ['KeyD'] };
const KEYS_ARROWS: Keys = {
  up: ['ArrowUp'],
  down: ['ArrowDown'],
  left: ['ArrowLeft'],
  right: ['ArrowRight'],
};

function same(a: Cell, b: Cell): boolean {
  return a.x === b.x && a.y === b.y;
}
function outOfBounds(c: Cell): boolean {
  return c.x < 0 || c.y < 0 || c.x >= COLS || c.y >= ROWS;
}
function makeSnake(hx: number, hy: number, dir: Cell, color: string, keys: Keys): Snake {
  const cells: Cell[] = [];
  for (let i = 0; i < START_LEN; i++) cells.push({ x: hx - dir.x * i, y: hy - dir.y * i });
  return { cells, dir: { x: dir.x, y: dir.y }, queue: [], color, score: 0, keys };
}
/** True if `target` overlaps the snake's body (optionally ignoring the tail that will vacate). */
function bodyHit(target: Cell, snake: Snake, skipTail: boolean): boolean {
  const n = snake.cells.length - (skipTail ? 1 : 0);
  for (let i = 0; i < n; i++) if (same(target, snake.cells[i])) return true;
  return false;
}

export default function createSnakeDuel(ctx: GameContext): GameHandle {
  const shell = new GameShell(ctx.root, { design: { width: W, height: H }, background: '#070a12' });
  const { keyboard, overlay, particles } = shell;
  const isDuel = ctx.mode === 'local';

  const snakes: Snake[] = [];
  let fruit: Cell | null = null;
  let phase: Phase = 'start';
  let winner: Winner = 'draw';
  let best = readBest(GAME_ID);
  let soloNewBest = false;
  let tickInterval = TICK_SOLO_START;
  let tickAcc = 0;
  let countdown = 0;
  let paused = false;
  let shake = 0;
  let time = 0;

  // ---- Setup ------------------------------------------------------------
  function resetGame(): void {
    snakes.length = 0;
    if (isDuel) {
      snakes.push(makeSnake(4, MIDY, { x: 1, y: 0 }, GREEN, KEYS_WASD));
      snakes.push(makeSnake(COLS - 5, MIDY, { x: -1, y: 0 }, PINK, KEYS_ARROWS));
    } else {
      snakes.push(makeSnake(6, MIDY, { x: 1, y: 0 }, GREEN, KEYS_SOLO));
    }
    tickInterval = isDuel ? TICK_DUEL : TICK_SOLO_START;
    tickAcc = 0;
    winner = 'draw';
    soloNewBest = false;
    spawnFruit();
  }

  function spawnFruit(): void {
    const taken = new Set<number>();
    for (const s of snakes) for (const c of s.cells) taken.add(c.y * COLS + c.x);
    const free: Cell[] = [];
    for (let y = 0; y < ROWS; y++)
      for (let x = 0; x < COLS; x++) if (!taken.has(y * COLS + x)) free.push({ x, y });
    fruit = free.length ? free[(Math.random() * free.length) | 0] : null;
  }

  // ---- Input ------------------------------------------------------------
  function enqueueTurn(s: Snake, dx: number, dy: number): void {
    const last = s.queue.length ? s.queue[s.queue.length - 1] : s.dir;
    // Reject no-ops and direct reversals (relative to the latest queued heading).
    if ((dx === last.x && dy === last.y) || (dx === -last.x && dy === -last.y)) return;
    if (s.queue.length < 2) s.queue.push({ x: dx, y: dy });
  }

  function readInput(): void {
    for (const s of snakes) {
      if (keyboard.justPressed(...s.keys.up)) enqueueTurn(s, 0, -1);
      else if (keyboard.justPressed(...s.keys.down)) enqueueTurn(s, 0, 1);
      else if (keyboard.justPressed(...s.keys.left)) enqueueTurn(s, -1, 0);
      else if (keyboard.justPressed(...s.keys.right)) enqueueTurn(s, 1, 0);
    }
  }

  function commitDir(s: Snake): void {
    const next = s.queue.shift();
    if (next) s.dir = next;
  }

  // ---- Simulation -------------------------------------------------------
  function onEat(s: Snake, cell: Cell): void {
    s.score++;
    spawnFruit();
    shell.audio.pickup();
    shake = Math.min(7, shake + 4);
    burst(cell, [s.color, '#ffffff', FRUIT_COLOR], 16, 170);
    if (!isDuel) tickInterval = Math.max(TICK_SOLO_MIN, tickInterval - TICK_SOLO_STEP);
  }

  function moveSnake(s: Snake, head: Cell, eat: boolean): void {
    s.cells.unshift(head);
    if (eat) onEat(s, head);
    else s.cells.pop();
  }

  function tickSolo(): void {
    const s = snakes[0];
    commitDir(s);
    const h = s.cells[0];
    const head: Cell = { x: (h.x + s.dir.x + COLS) % COLS, y: (h.y + s.dir.y + ROWS) % ROWS };
    const eat = !!(fruit && same(head, fruit));
    if (bodyHit(head, s, !eat)) {
      endSolo();
      return;
    }
    moveSnake(s, head, eat);
  }

  function tickDuel(): void {
    const a = snakes[0];
    const b = snakes[1];
    commitDir(a);
    commitDir(b);
    const ha: Cell = { x: a.cells[0].x + a.dir.x, y: a.cells[0].y + a.dir.y };
    const hb: Cell = { x: b.cells[0].x + b.dir.x, y: b.cells[0].y + b.dir.y };
    const wallA = outOfBounds(ha);
    const wallB = outOfBounds(hb);
    const eatA = !wallA && !!(fruit && same(ha, fruit));
    const eatB = !wallB && !!(fruit && same(hb, fruit));

    let deadA = wallA;
    let deadB = wallB;
    if (!wallA && (bodyHit(ha, a, !eatA) || bodyHit(ha, b, !eatB))) deadA = true;
    if (!wallB && (bodyHit(hb, b, !eatB) || bodyHit(hb, a, !eatA))) deadB = true;
    if (!wallA && !wallB) {
      // Head-on collision: same target cell, or swapping straight through.
      if (same(ha, hb)) deadA = deadB = true;
      if (same(ha, b.cells[0]) && same(hb, a.cells[0])) deadA = deadB = true;
    }

    if (deadA || deadB) {
      endDuel(deadA, deadB);
      return;
    }
    moveSnake(a, ha, eatA);
    moveSnake(b, hb, eatB);
  }

  function step(): void {
    if (isDuel) tickDuel();
    else tickSolo();
  }

  // ---- Round end --------------------------------------------------------
  function endSolo(): void {
    const s = snakes[0];
    soloNewBest = s.score > best;
    if (soloNewBest) best = s.score;
    ctx.reportScore?.(s.score);
    burst(s.cells[0], [s.color, '#ffffff'], 30, 240);
    shell.audio.explosion();
    shake = Math.min(22, shake + 18);
    phase = 'over';
    showOver();
  }

  function endDuel(deadA: boolean, deadB: boolean): void {
    if (deadA) burst(snakes[0].cells[0], [snakes[0].color, '#ffffff'], 28, 240);
    if (deadB) burst(snakes[1].cells[0], [snakes[1].color, '#ffffff'], 28, 240);
    shell.audio.explosion();
    shake = Math.min(24, shake + 18);
    winner = deadA && deadB ? 'draw' : deadA ? 1 : 0;
    phase = 'over';
    showOver();
  }

  function burst(cell: Cell, color: string[], count: number, speed: number): void {
    particles.emit(cell.x * CELL + CELL / 2, cell.y * CELL + CELL / 2, {
      count,
      speed,
      speedVar: speed * 0.5,
      color,
      life: 0.65,
      lifeVar: 0.25,
      size: 3.5,
      drag: 2.6,
    });
  }

  // ---- Update -----------------------------------------------------------
  function update(dt: number): void {
    if (shake > 0) shake = Math.max(0, shake - dt * 60);
    time += dt;

    if (phase === 'countdown') {
      readInput(); // let players pre-buffer their first turn
      countdown -= dt;
      if (countdown <= 0) {
        phase = 'play';
        tickAcc = 0;
        shell.audio.blip(760);
      }
      return;
    }
    if (phase !== 'play') return;

    readInput();
    tickAcc += dt;
    let guard = 0;
    while (tickAcc >= tickInterval && phase === 'play') {
      tickAcc -= tickInterval;
      step();
      if (++guard >= 5) {
        tickAcc = 0;
        break;
      }
    }
  }

  // ---- Render -----------------------------------------------------------
  function render(): void {
    const g = shell.ctx;
    g.save();
    if (shake > 0) g.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);

    drawGrid(g);
    drawBorder(g);
    drawFruit(g);
    for (const s of snakes) drawSnake(g, s);
    drawHud(g);
    if (phase === 'countdown') drawCountdown(g);

    g.restore();
  }

  function drawGrid(g: CanvasRenderingContext2D): void {
    g.strokeStyle = 'rgba(255,255,255,0.045)';
    g.lineWidth = 1;
    g.beginPath();
    for (let x = 1; x < COLS; x++) {
      g.moveTo(x * CELL, 0);
      g.lineTo(x * CELL, H);
    }
    for (let y = 1; y < ROWS; y++) {
      g.moveTo(0, y * CELL);
      g.lineTo(W, y * CELL);
    }
    g.stroke();
  }

  function drawBorder(g: CanvasRenderingContext2D): void {
    if (isDuel) {
      // Solid, glowing walls — they kill.
      withGlow(g, PINK, 10, () => {
        g.strokeStyle = 'rgba(244,114,182,0.5)';
        g.lineWidth = 4;
        g.strokeRect(2, 2, W - 4, H - 4);
      });
    } else {
      // Dashed, faint edge — a hint that the walls wrap around.
      g.save();
      g.strokeStyle = 'rgba(74,222,128,0.22)';
      g.lineWidth = 2;
      g.setLineDash([9, 12]);
      g.strokeRect(1, 1, W - 2, H - 2);
      g.restore();
    }
  }

  function drawFruit(g: CanvasRenderingContext2D): void {
    if (!fruit) return;
    const pulse = 0.5 + 0.5 * Math.sin(time * 5);
    const cx = fruit.x * CELL + CELL / 2;
    const cy = fruit.y * CELL + CELL / 2;
    const r = CELL * 0.28 + pulse * 2;
    withGlow(g, FRUIT_COLOR, 14 + pulse * 10, () => {
      g.fillStyle = FRUIT_COLOR;
      circle(g, cx, cy, r);
      g.fill();
    });
    g.fillStyle = 'rgba(255,255,255,0.85)';
    circle(g, cx - r * 0.25, cy - r * 0.25, r * 0.3);
    g.fill();
  }

  function drawSnake(g: CanvasRenderingContext2D, s: Snake): void {
    const pad = 3;
    const seg = CELL - pad * 2;
    withGlow(g, s.color, 12, () => {
      g.fillStyle = s.color;
      for (let i = s.cells.length - 1; i >= 0; i--) {
        const c = s.cells[i];
        const t = 1 - i / (s.cells.length + 5);
        g.globalAlpha = 0.5 + 0.5 * t;
        roundRect(g, c.x * CELL + pad, c.y * CELL + pad, seg, seg, i === 0 ? 9 : 7);
        g.fill();
      }
      g.globalAlpha = 1;
    });
    drawEyes(g, s);
  }

  function drawEyes(g: CanvasRenderingContext2D, s: Snake): void {
    const head = s.cells[0];
    const cx = head.x * CELL + CELL / 2;
    const cy = head.y * CELL + CELL / 2;
    const px = -s.dir.y;
    const py = s.dir.x;
    const fwd = CELL * 0.15;
    const side = CELL * 0.19;
    g.fillStyle = '#0b0f18';
    for (const sgn of [-1, 1]) {
      circle(g, cx + s.dir.x * fwd + px * side * sgn, cy + s.dir.y * fwd + py * side * sgn, CELL * 0.08);
      g.fill();
    }
  }

  function drawHud(g: CanvasRenderingContext2D): void {
    g.textBaseline = 'top';
    g.font = '700 22px "Space Grotesk", system-ui, sans-serif';
    if (isDuel) {
      g.textAlign = 'left';
      g.fillStyle = GREEN;
      g.fillText(`P1  ${snakes[0].cells.length}`, 18, 12);
      g.textAlign = 'right';
      g.fillStyle = PINK;
      g.fillText(`${snakes[1].cells.length}  P2`, W - 18, 12);
    } else {
      g.textAlign = 'left';
      g.fillStyle = GREEN;
      g.fillText(`SCORE  ${snakes[0].score}`, 18, 12);
      g.textAlign = 'right';
      g.fillStyle = 'rgba(255,255,255,0.55)';
      g.fillText(`BEST  ${best}`, W - 18, 12);
    }
  }

  function drawCountdown(g: CanvasRenderingContext2D): void {
    const n = Math.ceil(countdown);
    if (n <= 0) return;
    const f = countdown - (n - 1); // 1 → 0 across each second
    g.save();
    g.globalAlpha = Math.min(1, f * 1.5);
    g.translate(W / 2, H / 2);
    g.scale(1 + (1 - f) * 0.4, 1 + (1 - f) * 0.4);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = '700 132px "Space Grotesk", system-ui, sans-serif';
    withGlow(g, isDuel ? '#e8f0ff' : GREEN, 26, () => {
      g.fillStyle = '#ffffff';
      g.fillText(String(n), 0, 0);
    });
    g.restore();
  }

  // ---- Overlays ---------------------------------------------------------
  function showStart(): void {
    if (isDuel) {
      overlay.panel({
        title: 'Snake Duel',
        subtitle: 'Two snakes enter — last one slithering wins.',
        lines: [
          'P1 (green):  W A S D',
          'P2 (pink):  Arrow Keys',
          'Walls are solid — avoid them, your rival and yourself.',
          'Grab fruit to grow longer.',
        ],
        buttons: [{ label: 'Start', primary: true, key: 'Enter', onClick: beginCountdown }],
      });
    } else {
      overlay.panel({
        title: 'Snake Duel',
        subtitle: 'Solo run — chase your high score.',
        lines: [
          'Move:  W A S D  or  Arrow Keys',
          'Walls wrap around the edges.',
          'Eat fruit to grow and speed up.',
          'Do not bite yourself · Esc to pause.',
        ],
        buttons: [{ label: 'Start', primary: true, key: 'Enter', onClick: beginCountdown }],
      });
    }
  }

  function showOver(): void {
    if (isDuel) {
      const title = winner === 'draw' ? 'Draw!' : winner === 0 ? 'Green wins! 🎉' : 'Pink wins! 🎉';
      overlay.panel({
        title,
        subtitle: `P1  ${snakes[0].cells.length}   —   ${snakes[1].cells.length}  P2`,
        buttons: [
          { label: 'Rematch', primary: true, key: 'Enter', onClick: beginCountdown },
          { label: 'Exit', onClick: () => ctx.exit() },
        ],
      });
    } else {
      const s = snakes[0];
      overlay.panel({
        title: 'Game Over',
        subtitle: `Score  ${s.score}    ·    Best  ${best}`,
        lines: [soloNewBest && s.score > 0 ? 'New personal best! 🎉' : `You reached ${s.cells.length} segments.`],
        buttons: [
          { label: 'Play again', primary: true, key: 'Enter', onClick: beginCountdown },
          { label: 'Exit', onClick: () => ctx.exit() },
        ],
      });
    }
  }

  function showPause(): void {
    overlay.panel({
      title: 'Paused',
      buttons: [
        { label: 'Resume', primary: true, key: 'Esc', onClick: resumeGame },
        { label: 'Exit', onClick: () => ctx.exit() },
      ],
    });
  }

  // ---- Phase transitions ------------------------------------------------
  function beginCountdown(): void {
    if (phase !== 'start' && phase !== 'over') return;
    resetGame();
    overlay.hide();
    shell.audio.resume();
    paused = false;
    shell.setPaused(false);
    phase = 'countdown';
    countdown = COUNTDOWN_FROM;
  }

  function togglePause(): void {
    if (phase !== 'play' && phase !== 'countdown') return;
    paused = !paused;
    shell.setPaused(paused);
    if (paused) showPause();
    else overlay.hide();
  }

  function resumeGame(): void {
    if (!paused) return;
    paused = false;
    shell.setPaused(false);
    overlay.hide();
  }

  // Keys that must work while overlays are up (buttons only fire when focused).
  function onKey(e: KeyboardEvent): void {
    if (e.code === 'Enter') {
      if (phase === 'start' || phase === 'over') beginCountdown();
    } else if (e.code === 'Escape') {
      togglePause();
    }
  }
  window.addEventListener('keydown', onKey);

  // ---- Boot -------------------------------------------------------------
  resetGame(); // populate the board so it renders behind the start overlay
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
