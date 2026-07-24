/**
 * Connect Four — the timeless drop-and-connect duel.
 *
 * Seven columns, six rows. Click a column to drop your disc into the lowest
 * empty slot; line up four of your colour — across, up, or diagonally — before
 * your rival does. Supports solo (vs a minimax + alpha-beta AI that looks five
 * plies ahead), local hot-seat, and turn-based online rooms. Click driven with
 * a gravity-fed drop animation.
 */
import type { GameContext, GameHandle } from '@/engine/types';
import { GameShell, readBest } from '@/games/common';
import { roundRect, circle, withGlow } from '@/engine';

// --- Board dimensions (also drive the pure logic below) -------------------
const COLS = 7;
const ROWS = 6;

// --- Layout (design coordinates) ------------------------------------------
const W = 560;
const H = 620;
const CELL = 72;
const BOARD_W = COLS * CELL; // 504
const BOARD_H = ROWS * CELL; // 432
const HUD_H = 64;
const DROP_ZONE = 60;
const ORIGIN_X = (W - BOARD_W) / 2; // 28
const ORIGIN_Y = HUD_H + Math.round((H - HUD_H - DROP_ZONE - BOARD_H) / 2) + DROP_ZONE; // 156
const SPAWN_Y = ORIGIN_Y - CELL * 0.5; // disc birthplace, floating above the board
const PANEL_PAD = 14;
const DISC_R = CELL * 0.4;
const HOLE_R = CELL * 0.42;

// --- Palette --------------------------------------------------------------
const RED = '#ef4444';
const RED_SOFT = '#fca5a5';
const AMBER = '#f59e0b';
const AMBER_SOFT = '#fcd34d';
const BOARD_TOP = '#2a4bd0';
const BOARD_BOT = '#152a72';
const HOLE_DARK = '#080c17';
const FONT = '"Space Grotesk", system-ui, sans-serif';

// --- Tuning ---------------------------------------------------------------
const DROP_G = 11000; // px/s² — gravity for the falling disc (~0.11–0.28s drop)
const AI_DELAY = 0.32; // deliberate pause before the AI commits its move

// Disc encoding on the board: 0 empty · 1 red (player 0) · 2 amber (player 1).
const DISCS: Record<number, [string, string]> = {
  1: [RED, RED_SOFT],
  2: [AMBER, AMBER_SOFT],
};

// --------------------------------------------------------------------------
// Pure rules — operate on a flat Int8Array board (length COLS*ROWS).
// Row 0 is the top; discs settle toward the bottom (row ROWS-1).
// --------------------------------------------------------------------------
function idx(r: number, c: number): number {
  return r * COLS + c;
}

/** Lowest empty row in a column, or -1 if the column is full. */
function dropRowFor(b: Int8Array, col: number): number {
  for (let r = ROWS - 1; r >= 0; r--) if (b[idx(r, col)] === 0) return r;
  return -1;
}

function isBoardFull(b: Int8Array): boolean {
  for (let c = 0; c < COLS; c++) if (b[idx(0, c)] === 0) return false;
  return true;
}

const DIRS = [
  [0, 1],
  [1, 0],
  [1, 1],
  [1, -1],
] as const;

/** Count matching discs stepping away from (r,c) in one direction. */
function countDir(b: Int8Array, r: number, c: number, dr: number, dc: number, disc: number): number {
  let n = 0;
  r += dr;
  c += dc;
  while (r >= 0 && r < ROWS && c >= 0 && c < COLS && b[idx(r, c)] === disc) {
    n++;
    r += dr;
    c += dc;
  }
  return n;
}

/** Fast boolean win test through a single cell (no allocation) — used by the AI. */
function winAt(b: Int8Array, r: number, c: number, disc: number): boolean {
  for (const [dr, dc] of DIRS) {
    if (1 + countDir(b, r, c, dr, dc, disc) + countDir(b, r, c, -dr, -dc, disc) >= 4) return true;
  }
  return false;
}

/** The full run of ≥4 winning cells through (r0,c0), or null. Drives the glow. */
function winLineThrough(b: Int8Array, r0: number, c0: number, disc: number): [number, number][] | null {
  for (const [dr, dc] of DIRS) {
    const cells: [number, number][] = [[r0, c0]];
    let r = r0 + dr;
    let c = c0 + dc;
    while (r >= 0 && r < ROWS && c >= 0 && c < COLS && b[idx(r, c)] === disc) {
      cells.push([r, c]);
      r += dr;
      c += dc;
    }
    r = r0 - dr;
    c = c0 - dc;
    while (r >= 0 && r < ROWS && c >= 0 && c < COLS && b[idx(r, c)] === disc) {
      cells.unshift([r, c]);
      r -= dr;
      c -= dc;
    }
    if (cells.length >= 4) return cells;
  }
  return null;
}

// --------------------------------------------------------------------------
// AI — minimax with alpha-beta pruning, evaluating windows of four.
// ME = amber (player 1, disc 2); OPP = red (player 0, disc 1).
// --------------------------------------------------------------------------
const AI_ME = 2;
const AI_OPP = 1;
const SEARCH_DEPTH = 5;
const WIN_SCORE = 1_000_000;
const ORDER = [3, 2, 4, 1, 5, 0, 6]; // centre-out for better pruning

function aiDrop(b: Int8Array, h: Int8Array, col: number, disc: number): number {
  const r = ROWS - 1 - h[col];
  b[idx(r, col)] = disc;
  h[col]++;
  return r;
}
function aiUndo(b: Int8Array, h: Int8Array, col: number): void {
  h[col]--;
  b[idx(ROWS - 1 - h[col], col)] = 0;
}
function aiValid(h: Int8Array): number[] {
  const out: number[] = [];
  for (const c of ORDER) if (h[c] < ROWS) out.push(c);
  return out;
}

/** Score a window of four cells from the AI's perspective. */
function scoreWindow(w: number, x: number, y: number, z: number): number {
  let me = 0;
  let op = 0;
  for (const v of [w, x, y, z]) {
    if (v === AI_ME) me++;
    else if (v === AI_OPP) op++;
  }
  if (me > 0 && op > 0) return 0; // blocked window, no potential
  if (me > 0) return me === 4 ? 100000 : me === 3 ? 50 : me === 2 ? 10 : 1;
  if (op > 0) return op === 4 ? -100000 : op === 3 ? -58 : op === 2 ? -11 : -1;
  return 0;
}

/** Static evaluation: centre control + every window of four. */
function evaluate(b: Int8Array): number {
  let s = 0;
  for (let r = 0; r < ROWS; r++) {
    const v = b[idx(r, 3)];
    if (v === AI_ME) s += 6;
    else if (v === AI_OPP) s -= 6;
  }
  for (let r = 0; r < ROWS; r++)
    for (let c = 0; c <= COLS - 4; c++)
      s += scoreWindow(b[idx(r, c)], b[idx(r, c + 1)], b[idx(r, c + 2)], b[idx(r, c + 3)]);
  for (let c = 0; c < COLS; c++)
    for (let r = 0; r <= ROWS - 4; r++)
      s += scoreWindow(b[idx(r, c)], b[idx(r + 1, c)], b[idx(r + 2, c)], b[idx(r + 3, c)]);
  for (let r = 0; r <= ROWS - 4; r++)
    for (let c = 0; c <= COLS - 4; c++)
      s += scoreWindow(b[idx(r, c)], b[idx(r + 1, c + 1)], b[idx(r + 2, c + 2)], b[idx(r + 3, c + 3)]);
  for (let r = 3; r < ROWS; r++)
    for (let c = 0; c <= COLS - 4; c++)
      s += scoreWindow(b[idx(r, c)], b[idx(r - 1, c + 1)], b[idx(r - 2, c + 2)], b[idx(r - 3, c + 3)]);
  return s;
}

function minimax(
  b: Int8Array,
  h: Int8Array,
  depth: number,
  alpha: number,
  beta: number,
  turn: number,
): number {
  const cols = aiValid(h);
  if (cols.length === 0) return 0; // full board → draw
  if (depth === 0) return evaluate(b);

  if (turn === AI_ME) {
    let best = -Infinity;
    for (const c of cols) {
      const r = aiDrop(b, h, c, AI_ME);
      const val = winAt(b, r, c, AI_ME) ? WIN_SCORE - depth : minimax(b, h, depth - 1, alpha, beta, AI_OPP);
      aiUndo(b, h, c);
      if (val > best) best = val;
      if (best > alpha) alpha = best;
      if (alpha >= beta) break;
    }
    return best;
  }
  let best = Infinity;
  for (const c of cols) {
    const r = aiDrop(b, h, c, AI_OPP);
    const val = winAt(b, r, c, AI_OPP) ? -WIN_SCORE + depth : minimax(b, h, depth - 1, alpha, beta, AI_ME);
    aiUndo(b, h, c);
    if (val < best) best = val;
    if (best < beta) beta = best;
    if (alpha >= beta) break;
  }
  return best;
}

/** Choose the AI's column: take any win, block any loss, else search. */
function aiChoose(src: Int8Array): number {
  const b = src.slice();
  const h = new Int8Array(COLS);
  for (let c = 0; c < COLS; c++) {
    let n = 0;
    for (let r = 0; r < ROWS; r++) if (src[idx(r, c)] !== 0) n++;
    h[c] = n;
  }
  const cols = aiValid(h);
  if (cols.length === 0) return -1;

  // 1. Immediate win.
  for (const c of cols) {
    const r = aiDrop(b, h, c, AI_ME);
    const w = winAt(b, r, c, AI_ME);
    aiUndo(b, h, c);
    if (w) return c;
  }
  // 2. Block the opponent's immediate win.
  for (const c of cols) {
    const r = aiDrop(b, h, c, AI_OPP);
    const w = winAt(b, r, c, AI_OPP);
    aiUndo(b, h, c);
    if (w) return c;
  }
  // 3. Full-window search (exact at the root so the tie set is comparable).
  let best = -Infinity;
  let bestCols: number[] = cols.slice(0, 1);
  for (const c of cols) {
    const r = aiDrop(b, h, c, AI_ME);
    const val = winAt(b, r, c, AI_ME) ? WIN_SCORE : minimax(b, h, SEARCH_DEPTH - 1, -Infinity, Infinity, AI_OPP);
    aiUndo(b, h, c);
    if (val > best) {
      best = val;
      bestCols = [c];
    } else if (val === best) {
      bestCols.push(c);
    }
  }
  return bestCols[(Math.random() * bestCols.length) | 0];
}

// --------------------------------------------------------------------------
// Game module
// --------------------------------------------------------------------------
interface Falling {
  col: number;
  row: number;
  disc: number;
  y: number;
  vy: number;
}

type Phase = 'menu' | 'play' | 'over';

export default function createConnectFour(ctx: GameContext): GameHandle {
  const shell = new GameShell(ctx.root, {
    design: { width: W, height: H },
    background: '#070a12',
    preventKeys: ['Enter'],
  });
  const { overlay, particles } = shell;

  const solo = ctx.mode === 'solo';
  const online = ctx.mode === 'online-host' || ctx.mode === 'online-guest';
  const net = ctx.net ?? null;
  const myIndex = net ? net.playerIndex : -1;

  // --- State -------------------------------------------------------------
  const board = new Int8Array(COLS * ROWS);
  let phase: Phase = 'menu';
  let currentPlayer = 0; // 0 = red (host/first), 1 = amber
  let falling: Falling | null = null;
  let winner: number | null = null; // 0 or 1
  let draw = false;
  let winCells: [number, number][] | null = null;
  let winAnim = 0;
  let aiThinking = false;
  let aiTimer = 0;
  let hoverCol = -1;
  let popCell: [number, number] | null = null;
  let pop = 0;
  let time = 0;
  let shake = 0;
  let streak = 0;
  let best = readBest('connect-four');

  // --- Geometry ----------------------------------------------------------
  const colX = (c: number): number => ORIGIN_X + c * CELL + CELL / 2;
  const rowY = (r: number): number => ORIGIN_Y + r * CELL + CELL / 2;

  function colAt(x: number, y: number): number {
    if (x < ORIGIN_X || x >= ORIGIN_X + BOARD_W) return -1;
    if (y < ORIGIN_Y - DROP_ZONE || y >= ORIGIN_Y + BOARD_H + 12) return -1;
    return Math.min(COLS - 1, Math.max(0, ((x - ORIGIN_X) / CELL) | 0));
  }

  function isMyTurn(): boolean {
    if (online) return currentPlayer === myIndex;
    if (solo) return currentPlayer === 0;
    return true; // local hot-seat: both seats are human
  }
  function canLocalPlay(): boolean {
    return phase === 'play' && !falling && !aiThinking && isMyTurn();
  }
  function turnColor(): string {
    return currentPlayer === 0 ? RED : AMBER;
  }

  // --- Move flow ---------------------------------------------------------
  /** Begin dropping a disc into `col` for the current player, with validation. */
  function applyMove(col: number): void {
    if (phase !== 'play' || falling) return;
    if (col < 0 || col >= COLS) return;
    const row = dropRowFor(board, col);
    if (row < 0) return; // column full
    falling = { col, row, disc: currentPlayer + 1, y: SPAWN_Y, vy: 0 };
  }

  /** The falling disc reached its slot — commit it and resolve the turn. */
  function land(f: Falling): void {
    board[idx(f.row, f.col)] = f.disc;
    falling = null;
    popCell = [f.row, f.col];
    pop = 1;

    const x = colX(f.col);
    const y = rowY(f.row);
    const [col, soft] = DISCS[f.disc];
    particles.emit(x, y, {
      count: 16,
      speed: 160,
      speedVar: 80,
      size: 3.2,
      life: 0.5,
      color: [col, soft, '#ffffff'],
      angle: -Math.PI / 2,
      spread: Math.PI,
      gravity: 320,
    });
    shell.audio.blip(300 + f.col * 40 + (f.disc === 2 ? 26 : 0));
    shake = Math.min(6, shake + 3);

    const line = winLineThrough(board, f.row, f.col, f.disc);
    if (line) {
      winner = f.disc - 1;
      winCells = line;
      winAnim = 0;
      finishWin();
      return;
    }
    if (isBoardFull(board)) {
      finishDraw();
      return;
    }
    currentPlayer = currentPlayer === 0 ? 1 : 0;
    if (solo && currentPlayer === 1) {
      aiThinking = true;
      aiTimer = AI_DELAY;
    }
  }

  function finishWin(): void {
    phase = 'over';
    shell.audio.win();
    const cells = winCells!;
    const a = cells[0];
    const z = cells[cells.length - 1];
    const [col, soft] = DISCS[winner! + 1];
    particles.emit((colX(a[1]) + colX(z[1])) / 2, (rowY(a[0]) + rowY(z[0])) / 2, {
      count: 46,
      speed: 300,
      speedVar: 150,
      size: 4,
      life: 0.9,
      color: [col, soft, '#ffffff'],
      gravity: 140,
    });
    shake = Math.min(12, shake + 9);
    if (solo) {
      if (winner === 0) {
        streak++;
        if (streak > best) {
          best = streak;
          ctx.reportScore?.(best);
        }
      } else {
        streak = 0;
      }
    }
    showOver();
  }

  function finishDraw(): void {
    phase = 'over';
    draw = true;
    if (solo) streak = 0;
    shell.audio.blip(200);
    showOver();
  }

  // --- Match lifecycle ---------------------------------------------------
  /** Restore the identical empty starting position (shared by rematch/reset). */
  function resetBoard(): void {
    board.fill(0);
    currentPlayer = 0;
    falling = null;
    winner = null;
    draw = false;
    winCells = null;
    winAnim = 0;
    aiThinking = false;
    aiTimer = 0;
    popCell = null;
    pop = 0;
    hoverCol = -1;
    particles.clear();
    phase = 'play';
    overlay.hide();
  }

  function newGame(): void {
    resetBoard();
    shell.audio.resume();
  }

  /** Rematch / restart honouring the online contract (only the host resets). */
  function hostOrLocalRestart(): void {
    if (online) {
      if (net?.isHost) {
        resetBoard();
        net.send({ t: 'reset' });
      }
    } else {
      newGame();
    }
  }

  // --- Overlays ----------------------------------------------------------
  function showStart(): void {
    overlay.panel({
      title: 'Connect Four',
      subtitle: solo
        ? 'You are Red. Drop four in a row before the AI does.'
        : 'Hot-seat duel — Red vs Amber.',
      lines: solo
        ? ['Click a column to drop a disc.', `Best streak: ${best} · Esc restarts`]
        : ['Take turns dropping discs.', 'Four in a row wins · Esc restarts'],
      buttons: [{ label: 'Play', primary: true, key: 'Enter', onClick: newGame }],
    });
  }

  function showOver(): void {
    let title: string;
    if (draw) title = 'Draw!';
    else if (winner === null) title = 'Game over';
    else if (solo) title = winner === 0 ? 'You win! 🎉' : 'Computer wins';
    else if (online) title = winner === myIndex ? 'You win! 🎉' : 'Opponent wins';
    else title = winner === 0 ? 'Red wins! 🎉' : 'Amber wins! 🎉';

    const guest = online && !net?.isHost;
    const lines: string[] = [];
    if (solo) lines.push(`Streak: ${streak} · Best: ${best}`);
    if (guest) lines.push('Waiting for host…');

    overlay.panel({
      title,
      lines: lines.length ? lines : undefined,
      buttons: [
        ...(guest
          ? []
          : [
              {
                label: online ? 'Rematch' : 'Play again',
                primary: true,
                key: 'Enter',
                onClick: hostOrLocalRestart,
              },
            ]),
        { label: 'Exit', onClick: () => ctx.exit() },
      ],
    });
  }

  // --- Update ------------------------------------------------------------
  function update(dt: number): void {
    time += dt;
    if (shake > 0) shake = Math.max(0, shake - dt * 40);
    if (pop > 0) pop = Math.max(0, pop - dt * 5);
    if (winner !== null && winAnim < 1) winAnim = Math.min(1, winAnim + dt * 3);

    if (falling) {
      falling.vy += DROP_G * dt;
      falling.y += falling.vy * dt;
      const target = rowY(falling.row);
      if (falling.y >= target) {
        falling.y = target;
        land(falling);
      }
    }

    if (aiThinking && !falling && phase === 'play') {
      aiTimer -= dt;
      if (aiTimer <= 0) {
        aiThinking = false;
        const c = aiChoose(board);
        if (c >= 0) applyMove(c);
      }
    }
  }

  // --- Render ------------------------------------------------------------
  function drawDisc(x: number, y: number, r: number, disc: number, alpha: number, glow: number): void {
    const g = shell.ctx;
    const [col, soft] = DISCS[disc];
    g.save();
    g.globalAlpha = alpha;
    withGlow(g, col, glow, () => {
      const grd = g.createRadialGradient(x - r * 0.32, y - r * 0.36, r * 0.15, x, y, r);
      grd.addColorStop(0, soft);
      grd.addColorStop(1, col);
      g.fillStyle = grd;
      circle(g, x, y, r);
      g.fill();
    });
    g.globalAlpha = alpha * 0.5;
    g.strokeStyle = 'rgba(0,0,0,0.25)';
    g.lineWidth = 2;
    circle(g, x, y, r - 1);
    g.stroke();
    g.restore();
  }

  function drawHole(x: number, y: number): void {
    const g = shell.ctx;
    g.fillStyle = HOLE_DARK;
    circle(g, x, y, HOLE_R);
    g.fill();
    g.strokeStyle = 'rgba(0,0,0,0.55)';
    g.lineWidth = 3;
    circle(g, x, y, HOLE_R);
    g.stroke();
    g.strokeStyle = 'rgba(255,255,255,0.05)';
    g.lineWidth = 1.5;
    circle(g, x, y, HOLE_R - 2);
    g.stroke();
  }

  function drawPanel(): void {
    const g = shell.ctx;
    const px = ORIGIN_X - PANEL_PAD;
    const py = ORIGIN_Y - PANEL_PAD;
    const pw = BOARD_W + PANEL_PAD * 2;
    const ph = BOARD_H + PANEL_PAD * 2;
    const grd = g.createLinearGradient(0, py, 0, py + ph);
    grd.addColorStop(0, BOARD_TOP);
    grd.addColorStop(1, BOARD_BOT);
    withGlow(g, BOARD_TOP, 18, () => {
      g.fillStyle = grd;
      roundRect(g, px, py, pw, ph, 20);
      g.fill();
    });
    g.strokeStyle = 'rgba(147,176,255,0.5)';
    g.lineWidth = 2;
    roundRect(g, px, py, pw, ph, 20);
    g.stroke();
  }

  function drawHeader(): void {
    const g = shell.ctx;
    let text: string;
    let color: string;
    let dot: string | null;
    if (phase === 'over' && draw) {
      text = 'Draw!';
      color = '#cbd5e1';
      dot = null;
    } else if (phase === 'over' && winner === null) {
      text = 'Game over';
      color = '#cbd5e1';
      dot = null;
    } else if (phase === 'over') {
      color = winner === 0 ? RED : AMBER;
      dot = color;
      if (solo) text = winner === 0 ? 'You win!' : 'Computer wins';
      else if (online) text = winner === myIndex ? 'You win!' : 'Opponent wins';
      else text = winner === 0 ? 'Red wins!' : 'Amber wins!';
    } else {
      color = turnColor();
      dot = color;
      if (solo) text = currentPlayer === 0 ? 'Your turn' : 'Computer thinking…';
      else if (online) text = isMyTurn() ? 'Your turn' : "Opponent's turn";
      else text = currentPlayer === 0 ? "Red's turn" : "Amber's turn";
    }

    g.font = `700 25px ${FONT}`;
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    const tw = g.measureText(text).width;
    const gap = dot ? 26 : 0;
    const startX = (W - (tw + gap)) / 2;
    const cy = HUD_H / 2;
    if (dot) {
      withGlow(g, dot, 12, () => {
        g.fillStyle = dot!;
        circle(g, startX + 9, cy, 9);
        g.fill();
      });
    }
    g.fillStyle = color;
    g.fillText(text, startX + gap, cy);
  }

  function render(): void {
    const g = shell.ctx;
    g.save();
    if (shake > 0) g.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);

    drawPanel();

    // Column hover highlight (only when the local player can actually drop).
    if (hoverCol >= 0 && canLocalPlay()) {
      g.save();
      g.globalAlpha = 0.1;
      g.fillStyle = turnColor();
      roundRect(g, ORIGIN_X + hoverCol * CELL + 3, ORIGIN_Y - 6, CELL - 6, BOARD_H + 12, 12);
      g.fill();
      g.restore();
    }

    // Holes + settled discs.
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const x = colX(c);
        const y = rowY(r);
        drawHole(x, y);
        const v = board[idx(r, c)];
        if (!v) continue;
        const isWin = winCells !== null && winCells.some(([wr, wc]) => wr === r && wc === c);
        const glow = isWin ? 16 + 16 * (0.5 + 0.5 * Math.sin(time * 6)) : 12;
        let rr = DISC_R;
        if (popCell && popCell[0] === r && popCell[1] === c) rr *= 1 + 0.14 * pop;
        drawDisc(x, y, rr, v, 1, glow);
      }
    }

    // Winning connector line, drawn on with a sweep.
    if (winCells && winner !== null) {
      const a = winCells[0];
      const z = winCells[winCells.length - 1];
      const x1 = colX(a[1]);
      const y1 = rowY(a[0]);
      const x2 = colX(z[1]);
      const y2 = rowY(z[0]);
      const col = winner === 0 ? RED : AMBER;
      withGlow(g, col, 24, () => {
        g.strokeStyle = 'rgba(255,255,255,0.92)';
        g.lineWidth = 6;
        g.lineCap = 'round';
        g.globalAlpha = 0.55 + 0.45 * (0.5 + 0.5 * Math.sin(time * 6));
        g.beginPath();
        g.moveTo(x1, y1);
        g.lineTo(x1 + (x2 - x1) * winAnim, y1 + (y2 - y1) * winAnim);
        g.stroke();
      });
      g.globalAlpha = 1;
    }

    // The falling disc, on top of the board.
    if (falling) drawDisc(colX(falling.col), falling.y, DISC_R, falling.disc, 1, 16);

    // Ghost preview of where the hovered drop will land.
    if (hoverCol >= 0 && canLocalPlay() && dropRowFor(board, hoverCol) >= 0) {
      const bob = Math.sin(time * 3) * 2;
      drawDisc(colX(hoverCol), SPAWN_Y + bob, DISC_R, currentPlayer + 1, 0.4, 18);
    }

    g.restore();

    drawHeader();
  }

  // --- Input -------------------------------------------------------------
  function onPointer(e: PointerEvent): void {
    shell.audio.resume();
    if (!canLocalPlay()) return;
    const { x, y } = shell.surface.toLocal(e);
    const col = colAt(x, y);
    if (col < 0) return;
    if (dropRowFor(board, col) < 0) {
      shell.audio.blip(150);
      return;
    }
    applyMove(col);
    if (online) net?.send({ t: 'move', col });
  }

  function onMove(e: PointerEvent): void {
    const { x, y } = shell.surface.toLocal(e);
    hoverCol = colAt(x, y);
  }
  function onLeave(): void {
    hoverCol = -1;
  }

  function onKey(e: KeyboardEvent): void {
    if (e.code === 'Escape') {
      e.preventDefault();
      hostOrLocalRestart();
      return;
    }
    if (e.code === 'Enter' || e.code === 'Space') {
      if (phase === 'menu') {
        e.preventDefault();
        newGame();
      } else if (phase === 'over') {
        e.preventDefault();
        hostOrLocalRestart();
      }
    }
  }

  // --- Networking --------------------------------------------------------
  let offMsg: (() => void) | undefined;
  let offPres: (() => void) | undefined;
  if (net) {
    offMsg = net.onMessage((data) => {
      const m = data as { t?: string; col?: number };
      if (m.t === 'move' && typeof m.col === 'number') applyMove(m.col);
      else if (m.t === 'reset') resetBoard();
    });
    offPres = net.onPresence((count) => {
      if (count < 2 && phase !== 'over') {
        phase = 'over';
        winner = null;
        falling = null;
        overlay.panel({
          title: 'Opponent left',
          subtitle: 'They disconnected from the room.',
          buttons: [{ label: 'Exit', primary: true, onClick: () => ctx.exit() }],
        });
      }
    });
  }

  // --- Boot --------------------------------------------------------------
  const canvas = shell.surface.canvas;
  canvas.addEventListener('pointerdown', onPointer);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerleave', onLeave);
  window.addEventListener('keydown', onKey);

  shell.onUpdate(update);
  shell.onRender(render);
  shell.start();

  if (online) {
    // The lobby already established the room, so both peers begin from the
    // identical empty board (host = red moves first). No initial handshake.
    resetBoard();
  } else {
    showStart();
  }

  return {
    destroy() {
      canvas.removeEventListener('pointerdown', onPointer);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerleave', onLeave);
      window.removeEventListener('keydown', onKey);
      offMsg?.();
      offPres?.();
      shell.destroy();
    },
  };
}
