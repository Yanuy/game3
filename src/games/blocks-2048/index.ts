/**
 * 2048 Neon — the classic slide-and-merge puzzle with buttery tile animation,
 * a value-scaled neon palette, undo, and touch/mouse swipe support.
 * Solo only. Reaches 2048 to win, keep going for a higher score.
 */
import type { GameContext, GameHandle } from '@/engine/types';
import { GameShell, readBest } from '@/games/common';
import { clamp, lerp, roundRect, withGlow } from '@/engine';

const GAME_ID = 'blocks-2048';

// ---- Layout (design space) ----------------------------------------------
const W = 480;
const H = 600;
const PAD = 24;
const GAP = 12;
const BOARD = W - PAD * 2; // 432
const CELL = (BOARD - GAP * 5) / 4; // 93
const boardX = PAD;
const boardY = 150;
const RADIUS = 14;

const ANIM_DUR = 0.12; // seconds — slide + pop
const SWIPE_MIN = 24; // min swipe distance in design px
const FONT = '"Space Grotesk", system-ui, sans-serif';

function cellX(col: number): number {
  return boardX + GAP + col * (CELL + GAP);
}
function cellY(row: number): number {
  return boardY + GAP + row * (CELL + GAP);
}

// ---- Neon palette (cool blue/teal → magenta/gold) ------------------------
interface Skin {
  a: string; // gradient top
  b: string; // gradient bottom
  glow: string;
  text: string;
}

const SKINS: Record<number, Skin> = {
  2: { a: '#41577f', b: '#2c3d5c', glow: '#6d8bc0', text: '#dfe9ff' },
  4: { a: '#3f7bbf', b: '#2a568c', glow: '#5fa0e0', text: '#eaf3ff' },
  8: { a: '#1f9d8f', b: '#14746a', glow: '#3fe0cb', text: '#ecfffb' },
  16: { a: '#12b48f', b: '#0c8a6d', glow: '#3affce', text: '#04231c' },
  32: { a: '#3fd06a', b: '#26a24e', glow: '#65ff92', text: '#04220f' },
  64: { a: '#a3e635', b: '#7bbb1e', glow: '#caff60', text: '#152300' },
  128: { a: '#f5cf3d', b: '#d3a512', glow: '#ffe877', text: '#241c00' },
  256: { a: '#fb9a3c', b: '#df741d', glow: '#ffbd77', text: '#241200' },
  512: { a: '#fb6f8f', b: '#df4a6c', glow: '#ff93ac', text: '#2a0611' },
  1024: { a: '#f45fc0', b: '#cf3ba0', glow: '#ff8fda', text: '#2a0522' },
  2048: { a: '#e879f9', b: '#c026d3', glow: '#f7a8ff', text: '#f9ecff' },
};
const SKIN_HIGH: Skin = { a: '#ffd54a', b: '#e6b21f', glow: '#fff0a0', text: '#332400' };

function skin(v: number): Skin {
  return SKINS[v] ?? SKIN_HIGH;
}

function fontFor(v: number): number {
  const d = String(v).length;
  if (d <= 2) return 46;
  if (d === 3) return 38;
  if (d === 4) return 30;
  return 24;
}

// ---- Easing --------------------------------------------------------------
function easeOutCubic(x: number): number {
  return 1 - Math.pow(1 - x, 3);
}
function easeOutBack(x: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

// ---- Model ---------------------------------------------------------------
type Dir = 'left' | 'right' | 'up' | 'down';
const VEC: Record<Dir, { dr: number; dc: number }> = {
  left: { dr: 0, dc: -1 },
  right: { dr: 0, dc: 1 },
  up: { dr: -1, dc: 0 },
  down: { dr: 1, dc: 0 },
};

interface Tile {
  id: number;
  value: number;
  row: number;
  col: number;
  prevRow: number; // animate from
  prevCol: number;
  spawn: boolean; // pop-in
  merged: boolean; // pop on merge
  hasMerged: boolean; // guard: one merge per move
}

interface Snap {
  values: number[]; // 16, row-major, 0 = empty
  score: number;
  wonShown: boolean;
}

type Phase = 'start' | 'play' | 'won' | 'over';

export default function create2048(ctx: GameContext): GameHandle {
  const shell = new GameShell(ctx.root, { design: { width: W, height: H }, background: '#070a12' });
  const { overlay } = shell;
  const canvas = shell.surface.canvas;
  canvas.style.touchAction = 'none';

  const board: (Tile | null)[][] = Array.from({ length: 4 }, () =>
    Array<Tile | null>(4).fill(null),
  );
  const ghosts: Tile[] = [];

  let score = 0;
  let best = readBest(GAME_ID);
  let phase: Phase = 'start';
  let wonShown = false;
  let animT = ANIM_DUR; // settled
  let pendingDir: Dir | null = null;
  let history: Snap | null = null;
  let nextId = 1;

  // ---- Helpers ----------------------------------------------------------
  function eachTile(fn: (t: Tile) => void): void {
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        const t = board[r][c];
        if (t) fn(t);
      }
    }
  }

  function makeTile(value: number, row: number, col: number, spawn: boolean): Tile {
    return { id: nextId++, value, row, col, prevRow: row, prevCol: col, spawn, merged: false, hasMerged: false };
  }

  function spawnTile(): void {
    const empties: { r: number; c: number }[] = [];
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        if (!board[r][c]) empties.push({ r, c });
      }
    }
    if (!empties.length) return;
    const cell = empties[(Math.random() * empties.length) | 0];
    board[cell.r][cell.c] = makeTile(Math.random() < 0.9 ? 2 : 4, cell.r, cell.c, true);
  }

  function hasMoves(): boolean {
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        const t = board[r][c];
        if (!t) return true;
        if (r < 3 && board[r + 1][c]?.value === t.value) return true;
        if (c < 3 && board[r][c + 1]?.value === t.value) return true;
      }
    }
    return false;
  }

  function snapshot(): Snap {
    const values: number[] = [];
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        const t = board[r][c];
        values.push(t ? t.value : 0);
      }
    }
    return { values, score, wonShown };
  }

  // ---- Move engine ------------------------------------------------------
  interface MoveResult {
    changed: boolean;
    merges: { r: number; c: number; value: number }[];
    got2048: boolean;
  }

  function executeMove(dir: Dir): MoveResult {
    const v = VEC[dir];
    // Prepare: remember where each tile starts, reset per-move flags.
    ghosts.length = 0;
    eachTile((t) => {
      t.prevRow = t.row;
      t.prevCol = t.col;
      t.spawn = false;
      t.merged = false;
      t.hasMerged = false;
    });

    const rows = v.dr > 0 ? [3, 2, 1, 0] : [0, 1, 2, 3];
    const cols = v.dc > 0 ? [3, 2, 1, 0] : [0, 1, 2, 3];
    const merges: { r: number; c: number; value: number }[] = [];
    let changed = false;
    let got2048 = false;

    for (const r of rows) {
      for (const c of cols) {
        const tile = board[r][c];
        if (!tile) continue;

        // Slide as far as possible in the move direction.
        let fr = r;
        let fc = c;
        for (;;) {
          const nr = fr + v.dr;
          const nc = fc + v.dc;
          if (nr < 0 || nr > 3 || nc < 0 || nc > 3 || board[nr][nc]) break;
          fr = nr;
          fc = nc;
        }
        const tr = fr + v.dr;
        const tc = fc + v.dc;
        const target = tr >= 0 && tr < 4 && tc >= 0 && tc < 4 ? board[tr][tc] : null;

        if (target && target.value === tile.value && !target.hasMerged) {
          // Merge: incoming tile slides into the target cell (as a ghost),
          // and a brand-new doubled tile pops in its place.
          const newValue = tile.value * 2;
          const merged = makeTile(newValue, tr, tc, false);
          merged.merged = true;
          merged.hasMerged = true;
          tile.row = tr;
          tile.col = tc;
          ghosts.push(tile);
          board[r][c] = null;
          board[tr][tc] = merged;
          score += newValue;
          merges.push({ r: tr, c: tc, value: newValue });
          if (newValue === 2048) got2048 = true;
          changed = true;
        } else if (fr !== r || fc !== c) {
          board[r][c] = null;
          tile.row = fr;
          tile.col = fc;
          board[fr][fc] = tile;
          changed = true;
        }
      }
    }
    return { changed, merges, got2048 };
  }

  function applyMove(dir: Dir): void {
    if (phase !== 'play') return;
    const snap = snapshot();
    const res = executeMove(dir);
    if (!res.changed) return;

    history = snap;
    animT = 0;

    if (res.merges.length) {
      shell.audio.pickup();
      let top = 0;
      for (const m of res.merges) {
        top = Math.max(top, m.value);
        const sk = skin(m.value);
        shell.particles.emit(cellX(m.c) + CELL / 2, cellY(m.r) + CELL / 2, {
          count: 10,
          speed: 150,
          speedVar: 70,
          size: 3,
          sizeVar: 2,
          life: 0.45,
          color: [sk.glow, '#ffffff', sk.a],
        });
      }
      shell.audio.tone({
        freq: clamp(200 + Math.log2(top) * 46, 200, 880),
        duration: 0.12,
        type: 'triangle',
        volume: 0.16,
      });
    } else {
      shell.audio.blip(500);
    }

    spawnTile();

    if (score > best) {
      best = score;
      ctx.reportScore?.(score);
    }

    if (res.got2048 && !wonShown) {
      wonShown = true;
      phase = 'won';
      shell.audio.win();
      showWin();
      return;
    }
    if (!hasMoves()) {
      phase = 'over';
      shell.audio.fail();
      showOver();
    }
  }

  function requestMove(dir: Dir): void {
    if (phase !== 'play') return;
    if (animT < ANIM_DUR) {
      pendingDir = dir; // queue one; latest wins
      return;
    }
    applyMove(dir);
  }

  function undo(): void {
    if (!history) return;
    const s = history;
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) board[r][c] = null;
    for (let i = 0; i < 16; i++) {
      const val = s.values[i];
      if (val > 0) board[(i / 4) | 0][i % 4] = makeTile(val, (i / 4) | 0, i % 4, false);
    }
    score = s.score;
    wonShown = s.wonShown;
    ghosts.length = 0;
    pendingDir = null;
    history = null;
    animT = ANIM_DUR;
    phase = 'play';
    overlay.hide();
    shell.audio.blip(320);
  }

  function newGame(): void {
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) board[r][c] = null;
    ghosts.length = 0;
    score = 0;
    wonShown = false;
    history = null;
    pendingDir = null;
    phase = 'play';
    overlay.hide();
    spawnTile();
    spawnTile();
    animT = 0;
  }

  // ---- Update -----------------------------------------------------------
  function update(dt: number): void {
    if (animT < ANIM_DUR) {
      animT = Math.min(ANIM_DUR, animT + dt);
      if (animT >= ANIM_DUR) {
        ghosts.length = 0;
        eachTile((t) => {
          t.spawn = false;
          t.merged = false;
        });
        if (pendingDir && phase === 'play') {
          const d = pendingDir;
          pendingDir = null;
          applyMove(d);
        }
      }
    }
  }

  // ---- Render -----------------------------------------------------------
  function drawTile(g: CanvasRenderingContext2D, x: number, y: number, value: number, scale: number): void {
    if (scale < 0.01) return;
    const cx = x + CELL / 2;
    const cy = y + CELL / 2;
    const sk = skin(value);

    g.save();
    if (scale !== 1) {
      g.translate(cx, cy);
      g.scale(scale, scale);
      g.translate(-cx, -cy);
    }

    withGlow(g, sk.glow, 14, () => {
      const grad = g.createLinearGradient(x, y, x, y + CELL);
      grad.addColorStop(0, sk.a);
      grad.addColorStop(1, sk.b);
      g.fillStyle = grad;
      roundRect(g, x, y, CELL, CELL, RADIUS);
      g.fill();
    });

    // Glossy top highlight.
    g.save();
    roundRect(g, x, y, CELL, CELL, RADIUS);
    g.clip();
    const gloss = g.createLinearGradient(x, y, x, y + CELL * 0.6);
    gloss.addColorStop(0, 'rgba(255,255,255,0.22)');
    gloss.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gloss;
    g.fillRect(x, y, CELL, CELL * 0.6);
    g.restore();

    g.fillStyle = sk.text;
    g.font = `800 ${fontFor(value)}px ${FONT}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(String(value), cx, cy + 1);

    g.restore();
  }

  function drawStat(g: CanvasRenderingContext2D, x: number, label: string, value: number): void {
    const pw = 96;
    const ph = 58;
    const py = 24;
    roundRect(g, x, py, pw, ph, 12);
    g.fillStyle = 'rgba(255,255,255,0.06)';
    g.fill();
    g.fillStyle = 'rgba(159,180,255,0.85)';
    g.font = `700 11px ${FONT}`;
    g.textAlign = 'center';
    g.textBaseline = 'top';
    g.fillText(label, x + pw / 2, py + 9);
    g.fillStyle = '#ffffff';
    g.font = `800 22px ${FONT}`;
    g.textBaseline = 'alphabetic';
    g.fillText(String(value), x + pw / 2, py + ph - 11);
  }

  function render(): void {
    const g = shell.ctx;
    const raw = clamp(animT / ANIM_DUR, 0, 1);
    const slide = easeOutCubic(raw);

    // --- Header ---
    g.textAlign = 'left';
    g.textBaseline = 'alphabetic';
    g.font = `800 32px ${FONT}`;
    withGlow(g, '#6ee7ff', 16, () => {
      g.fillStyle = '#dff1ff';
      g.fillText('2048', PAD, 54);
    });
    const w2048 = g.measureText('2048').width;
    withGlow(g, '#f472b6', 16, () => {
      g.fillStyle = '#f9a8e0';
      g.fillText(' NEON', PAD + w2048, 54);
    });

    g.font = `600 12px ${FONT}`;
    g.fillStyle = 'rgba(159,180,255,0.55)';
    g.fillText('Arrows / WASD · swipe · U undo · Esc new', PAD, 94);

    drawStat(g, W - PAD - 96, 'BEST', best);
    drawStat(g, W - PAD - 96 - 10 - 96, 'SCORE', score);

    // --- Board panel + empty slots ---
    withGlow(g, '#1a2740', 20, () => {
      g.fillStyle = '#0b1220';
      roundRect(g, boardX, boardY, BOARD, BOARD, 18);
      g.fill();
    });
    g.strokeStyle = 'rgba(110,231,255,0.10)';
    g.lineWidth = 1.5;
    roundRect(g, boardX, boardY, BOARD, BOARD, 18);
    g.stroke();

    g.fillStyle = 'rgba(255,255,255,0.035)';
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        roundRect(g, cellX(c), cellY(r), CELL, CELL, RADIUS);
        g.fill();
      }
    }

    // --- Ghosts (absorbed tiles sliding under a merge) ---
    for (const gh of ghosts) {
      const gx = lerp(cellX(gh.prevCol), cellX(gh.col), slide);
      const gy = lerp(cellY(gh.prevRow), cellY(gh.row), slide);
      drawTile(g, gx, gy, gh.value, 1);
    }

    // --- Tiles ---
    eachTile((t) => {
      const x = lerp(cellX(t.prevCol), cellX(t.col), slide);
      const y = lerp(cellY(t.prevRow), cellY(t.row), slide);
      let scale = 1;
      if (t.spawn) {
        scale = easeOutBack(clamp((raw - 0.4) / 0.6, 0, 1));
      } else if (t.merged) {
        scale = 1 + 0.22 * Math.sin(Math.PI * raw);
      }
      drawTile(g, x, y, t.value, scale);
    });
  }

  // ---- Overlays ---------------------------------------------------------
  function showStart(): void {
    overlay.panel({
      title: '2048 Neon',
      subtitle: 'Join matching tiles to reach 2048.',
      lines: ['Arrows / WASD or swipe to slide all tiles.', 'Equal tiles merge · U = undo · Esc = new game'],
      buttons: [
        {
          label: 'Play',
          primary: true,
          key: 'Enter',
          onClick: () => {
            shell.audio.resume();
            newGame();
          },
        },
      ],
    });
  }

  function showWin(): void {
    overlay.panel({
      title: 'You made 2048! 🎉',
      subtitle: `Score ${score}`,
      lines: ['Keep merging to chase a higher score.'],
      buttons: [
        {
          label: 'Keep going',
          primary: true,
          key: 'Enter',
          onClick: () => {
            overlay.hide();
            phase = 'play';
            if (!hasMoves()) {
              phase = 'over';
              showOver();
            }
          },
        },
        {
          label: 'New game',
          onClick: () => {
            shell.audio.resume();
            newGame();
          },
        },
      ],
    });
  }

  function showOver(): void {
    overlay.panel({
      title: 'Game over',
      subtitle: `Score ${score}  ·  Best ${best}`,
      buttons: [
        {
          label: 'New game',
          primary: true,
          key: 'Enter',
          onClick: () => {
            shell.audio.resume();
            newGame();
          },
        },
        { label: 'Exit', onClick: () => ctx.exit() },
      ],
    });
  }

  // ---- Keyboard ---------------------------------------------------------
  function onKey(e: KeyboardEvent): void {
    if (e.repeat) return;
    const c = e.code;
    if (phase === 'play') {
      switch (c) {
        case 'ArrowLeft':
        case 'KeyA':
          requestMove('left');
          break;
        case 'ArrowRight':
        case 'KeyD':
          requestMove('right');
          break;
        case 'ArrowUp':
        case 'KeyW':
          requestMove('up');
          break;
        case 'ArrowDown':
        case 'KeyS':
          requestMove('down');
          break;
        case 'KeyU':
          undo();
          break;
        case 'Escape':
          newGame();
          break;
        default:
          break;
      }
    } else if (c === 'KeyU') {
      undo();
    } else if (c === 'Escape' && phase !== 'start') {
      newGame();
    }
  }

  // ---- Pointer / swipe --------------------------------------------------
  let startX = 0;
  let startY = 0;
  let swiping = false;

  function onPointerDown(e: PointerEvent): void {
    shell.audio.resume();
    const p = shell.surface.toLocal(e);
    startX = p.x;
    startY = p.y;
    swiping = true;
  }
  function onPointerUp(e: PointerEvent): void {
    if (!swiping) return;
    swiping = false;
    const p = shell.surface.toLocal(e);
    const dx = p.x - startX;
    const dy = p.y - startY;
    const adx = Math.abs(dx);
    const ady = Math.abs(dy);
    if (Math.max(adx, ady) < SWIPE_MIN) return; // tap, not a swipe
    if (adx > ady) requestMove(dx > 0 ? 'right' : 'left');
    else requestMove(dy > 0 ? 'down' : 'up');
  }
  function onPointerCancel(): void {
    swiping = false;
  }

  window.addEventListener('keydown', onKey);
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerCancel);

  shell.onUpdate(update);
  shell.onRender(render);
  shell.start();
  showStart();

  return {
    destroy() {
      window.removeEventListener('keydown', onKey);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerCancel);
      shell.destroy();
    },
  };
}
