/**
 * Ultimate Tic-Tac-Toe — nine boards inside one.
 *
 * The cell you play in dictates which of the nine small boards your opponent
 * must play in next. Win a small board with three in a row; win the game by
 * claiming three small boards in a meta-line. Supports hot-seat (local) and a
 * thinking heuristic AI (solo). Turn-based and click driven.
 */
import type { GameContext, GameHandle } from '@/engine/types';
import { GameShell } from '@/games/common';
import { roundRect, withGlow, TAU } from '@/engine';

// --- Layout (design coordinates) -----------------------------------------
const W = 640;
const H = 640;
const HUD_H = 64;
const MARGIN = 44;
const BOARD = W - MARGIN * 2; // 552
const ORIGIN_X = MARGIN; // 44
const ORIGIN_Y = HUD_H + (H - HUD_H - BOARD) / 2; // 76
const S3 = BOARD / 3; // small-board size
const S9 = BOARD / 9; // cell size

// --- Palette --------------------------------------------------------------
const X_C = '#22d3ee';
const O_C = '#f472b6';
const X_SOFT = '#67e8f9';
const O_SOFT = '#f9a8d4';
const FRAME = '#9fb4ff';
const FONT = '"Space Grotesk", system-ui, sans-serif';

const AI_DELAY = 0.42;
const NUDGE_T = 0.5;

// The 8 winning triples, reused for both small boards and the meta grid.
const LINES = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
] as const;

// Positional weights the AI uses to bias toward strong squares/boards.
const CELL_BONUS = [3, 1, 3, 1, 5, 1, 3, 1, 3];
const BOARD_BONUS = [2, 0, 2, 0, 4, 0, 2, 0, 2];

// Cell / board values: 0 empty · 1 X · 2 O · 3 draw (boards only).
interface State {
  cells: Int8Array; // 81
  bwin: Int8Array; // 9 — resolved state of each small board
  turn: number; // 1 = X, 2 = O
  activeBoard: number; // forced board index, or -1 for "any"
  metaWinner: number; // 0 none · 1 · 2 · 3 draw
}

// --- Pure rule helpers (operate on raw arrays, used by AI + real state) ----
function boardWinnerOf(cells: Int8Array, b: number): number {
  const o = b * 9;
  for (const [i, j, k] of LINES) {
    const v = cells[o + i];
    if (v && v === cells[o + j] && v === cells[o + k]) return v;
  }
  return 0;
}

function boardFull(cells: Int8Array, b: number): boolean {
  const o = b * 9;
  for (let i = 0; i < 9; i++) if (!cells[o + i]) return false;
  return true;
}

function metaWinnerOf(bwin: Int8Array): number {
  for (const [i, j, k] of LINES) {
    const v = bwin[i];
    if (v && v !== 3 && v === bwin[j] && v === bwin[k]) return v;
  }
  return 0;
}

/** Legal moves given a position and the forced board (-1 = any). */
function legalMovesFor(
  cells: Int8Array,
  bwin: Int8Array,
  active: number,
): { b: number; c: number }[] {
  const boards: number[] = [];
  if (active >= 0 && bwin[active] === 0 && !boardFull(cells, active)) {
    boards.push(active);
  } else {
    for (let b = 0; b < 9; b++) if (bwin[b] === 0 && !boardFull(cells, b)) boards.push(b);
  }
  const out: { b: number; c: number }[] = [];
  for (const b of boards) for (let c = 0; c < 9; c++) if (!cells[b * 9 + c]) out.push({ b, c });
  return out;
}

/** Apply a move to a copy and return the resulting position + derived info. */
function simApply(
  cells: Int8Array,
  bwin: Int8Array,
  b: number,
  c: number,
  p: number,
): { nc: Int8Array; nb: Int8Array; meta: number; active: number } {
  const nc = cells.slice();
  const nb = bwin.slice();
  nc[b * 9 + c] = p;
  if (nb[b] === 0) {
    const w = boardWinnerOf(nc, b);
    if (w) nb[b] = w;
    else if (boardFull(nc, b)) nb[b] = 3;
  }
  const meta = metaWinnerOf(nb);
  let active = c;
  if (nb[active] !== 0 || boardFull(nc, active)) active = -1;
  return { nc, nb, meta, active };
}

/** Meta-lines where `p` holds two boards and the third is still winnable. */
function metaThreats(bwin: Int8Array, p: number): number {
  let n = 0;
  for (const [i, j, k] of LINES) {
    let pc = 0;
    let open = 0;
    for (const idx of [i, j, k]) {
      if (bwin[idx] === p) pc++;
      else if (bwin[idx] === 0) open++;
    }
    if (pc === 2 && open === 1) n++;
  }
  return n;
}

/** Would placing `p` at cell `c` of board `b` immediately win that board? */
function wouldWinBoard(cells: Int8Array, b: number, c: number, p: number): boolean {
  const o = b * 9;
  for (const line of LINES) {
    if (line[0] !== c && line[1] !== c && line[2] !== c) continue;
    let ok = true;
    for (const idx of line) {
      const v = idx === c ? p : cells[o + idx];
      if (v !== p) {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }
  return false;
}

export default function createUltimateTTT(ctx: GameContext): GameHandle {
  const shell = new GameShell(ctx.root, {
    design: { width: W, height: H },
    background: '#070a12',
    preventKeys: ['Enter'],
  });
  const { overlay, particles } = shell;
  const solo = ctx.mode === 'solo';
  const net = ctx.net ?? null;
  const online = ctx.mode === 'online-host' || ctx.mode === 'online-guest';
  // Host plays X (turn 1), guest plays O (turn 2).
  const myTurn = online && net ? (net.isHost ? 1 : 2) : 0;

  const state: State = {
    cells: new Int8Array(81),
    bwin: new Int8Array(9),
    turn: 1,
    activeBoard: -1,
    metaWinner: 0,
  };

  let phase: 'menu' | 'play' | 'over' = 'menu';
  let lastMove: { b: number; c: number } | null = null;
  let lastPop = 1; // 0→1 scale-in of the most recent glyph
  let metaLine: number[] | null = null;
  let metaLineAnim = 0;
  const boardWinAnim = new Float32Array(9);
  let aiPending = false;
  let aiTimer = 0;
  let time = 0;
  let shake = 0;
  let nudge = 0; // brief highlight boost after an illegal click

  // --- Geometry ----------------------------------------------------------
  function boardRect(b: number): { x: number; y: number; w: number; h: number } {
    return { x: ORIGIN_X + (b % 3) * S3, y: ORIGIN_Y + ((b / 3) | 0) * S3, w: S3, h: S3 };
  }
  function boardCenter(b: number): { x: number; y: number } {
    const r = boardRect(b);
    return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
  }
  function cellCenter(b: number, c: number): { x: number; y: number } {
    const col = (b % 3) * 3 + (c % 3);
    const row = ((b / 3) | 0) * 3 + ((c / 3) | 0);
    return { x: ORIGIN_X + col * S9 + S9 / 2, y: ORIGIN_Y + row * S9 + S9 / 2 };
  }

  function hit(x: number, y: number): { b: number; c: number } | null {
    if (x < ORIGIN_X || y < ORIGIN_Y || x >= ORIGIN_X + BOARD || y >= ORIGIN_Y + BOARD) return null;
    const col = Math.min(8, Math.max(0, ((x - ORIGIN_X) / S9) | 0));
    const row = Math.min(8, Math.max(0, ((y - ORIGIN_Y) / S9) | 0));
    const b = ((row / 3) | 0) * 3 + ((col / 3) | 0);
    const c = (row % 3) * 3 + (col % 3);
    return { b, c };
  }

  function isPlayable(b: number): boolean {
    if (state.bwin[b] !== 0 || boardFull(state.cells, b)) return false;
    if (state.activeBoard === -1) return true;
    return b === state.activeBoard;
  }
  function isActive(b: number): boolean {
    return phase === 'play' && state.metaWinner === 0 && isPlayable(b);
  }
  function boardsWon(p: number): number {
    let n = 0;
    for (let b = 0; b < 9; b++) if (state.bwin[b] === p) n++;
    return n;
  }

  // --- Core: apply a real move + juice -----------------------------------
  function place(b: number, c: number, p: number): void {
    state.cells[b * 9 + c] = p;
    lastMove = { b, c };
    lastPop = 0;

    const cc = cellCenter(b, c);
    particles.emit(cc.x, cc.y, {
      count: 14,
      speed: 150,
      size: 3,
      life: 0.5,
      color: p === 1 ? [X_C, X_SOFT, '#ffffff'] : [O_C, O_SOFT, '#ffffff'],
    });
    shell.audio.blip(p === 1 ? 680 : 520);
    shake = Math.min(6, shake + 3.5);

    // Resolve the small board this move landed in.
    if (state.bwin[b] === 0) {
      const w = boardWinnerOf(state.cells, b);
      if (w) {
        state.bwin[b] = w;
        boardWinAnim[b] = 0;
        const bc = boardCenter(b);
        particles.emit(bc.x, bc.y, {
          count: 26,
          speed: 230,
          size: 4,
          life: 0.75,
          color: w === 1 ? [X_C, '#ffffff'] : [O_C, '#ffffff'],
        });
        shell.audio.pickup();
        shake = Math.min(11, shake + 6);
      } else if (boardFull(state.cells, b)) {
        state.bwin[b] = 3;
      }
    }

    // Did that resolution win the whole game?
    const meta = metaWinnerOf(state.bwin);
    if (meta) {
      state.metaWinner = meta;
      setMetaLine(meta);
      const cx = ORIGIN_X + BOARD / 2;
      const cy = ORIGIN_Y + BOARD / 2;
      particles.emit(cx, cy, {
        count: 64,
        speed: 320,
        speedVar: 140,
        size: 4,
        life: 1,
        color: meta === 1 ? [X_C, X_SOFT, '#ffffff'] : [O_C, O_SOFT, '#ffffff'],
      });
      shell.audio.win();
      shake = Math.min(14, shake + 10);
      finishGame();
      return;
    }
    if (state.bwin.every((v) => v !== 0)) {
      state.metaWinner = 3;
      shell.audio.blip(300);
      finishGame();
      return;
    }

    // Hand the turn over. The played cell dictates the next forced board.
    let next = c;
    if (state.bwin[next] !== 0 || boardFull(state.cells, next)) next = -1;
    state.activeBoard = next;
    state.turn = p === 1 ? 2 : 1;
    if (solo && state.turn === 2) {
      aiPending = true;
      aiTimer = AI_DELAY;
    }
  }

  function setMetaLine(meta: number): void {
    for (const line of LINES) {
      if (state.bwin[line[0]] === meta && state.bwin[line[1]] === meta && state.bwin[line[2]] === meta) {
        metaLine = [line[0], line[1], line[2]];
        metaLineAnim = 0;
        return;
      }
    }
  }

  function finishGame(): void {
    phase = 'over';
    if (solo) ctx.reportScore?.(boardsWon(1));
    showOver();
  }

  // --- Heuristic AI (O = player 2), 2-ply reasoning ----------------------
  function chooseAIMove(): { b: number; c: number } | null {
    const me = 2;
    const opp = 1;
    const moves = legalMovesFor(state.cells, state.bwin, state.activeBoard);
    if (!moves.length) return null;

    let best = -Infinity;
    let bestMove = moves[0];
    for (const { b, c } of moves) {
      const r = simApply(state.cells, state.bwin, b, c, me);
      if (r.meta === me) return { b, c }; // take the outright win

      let s = 0;
      const wonBoard = r.nb[b] === me && state.bwin[b] === 0;
      if (wonBoard) {
        s += 45;
        // Claiming a board that builds (or forks) a meta threat is gold.
        s += metaThreats(r.nb, me) * 30;
      }
      // Deny the opponent an immediate small-board win at this square.
      if (wouldWinBoard(state.cells, b, c, opp)) s += 24;

      // Positional preference: central squares and central boards.
      s += CELL_BONUS[c];
      s += BOARD_BONUS[b];

      // Look one reply ahead: where does this send them, and how bad is it?
      const rep = opponentBest(r.nc, r.nb, r.active, opp);
      if (rep.winsMeta) s -= 500; // never hand over the game
      else {
        if (rep.winsBoard) s -= 14;
        s -= rep.threat * 22;
      }
      if (r.active === -1) s -= 7; // giving a free-choice move is a small gift

      s += Math.random() * 2; // tie-break variety
      if (s > best) {
        best = s;
        bestMove = { b, c };
      }
    }
    return bestMove;
  }

  function opponentBest(
    cells: Int8Array,
    bwin: Int8Array,
    active: number,
    opp: number,
  ): { winsMeta: boolean; winsBoard: boolean; threat: number } {
    const moves = legalMovesFor(cells, bwin, active);
    let winsMeta = false;
    let winsBoard = false;
    let threat = 0;
    for (const { b, c } of moves) {
      const r = simApply(cells, bwin, b, c, opp);
      if (r.meta === opp) {
        winsMeta = true;
        break;
      }
      if (r.nb[b] === opp && bwin[b] === 0) {
        winsBoard = true;
        threat = Math.max(threat, metaThreats(r.nb, opp));
      }
    }
    return { winsMeta, winsBoard, threat };
  }

  function doAIMove(): void {
    if (phase !== 'play' || state.metaWinner) return;
    const mv = chooseAIMove();
    if (mv) place(mv.b, mv.c, 2);
  }

  // --- Update ------------------------------------------------------------
  function update(dt: number): void {
    time += dt;
    if (lastPop < 1) lastPop = Math.min(1, lastPop + dt * 6);
    if (nudge > 0) nudge = Math.max(0, nudge - dt);
    if (shake > 0) shake = Math.max(0, shake - dt * 40);
    if (metaLine && metaLineAnim < 1) metaLineAnim = Math.min(1, metaLineAnim + dt * 2.5);
    for (let b = 0; b < 9; b++) {
      if (state.bwin[b] !== 0 && boardWinAnim[b] < 1) {
        boardWinAnim[b] = Math.min(1, boardWinAnim[b] + dt * 4);
      }
    }
    if (phase === 'play' && solo && state.turn === 2 && aiPending) {
      aiTimer -= dt;
      if (aiTimer <= 0) {
        aiPending = false;
        doAIMove();
      }
    }
  }

  // --- Glyph drawing -----------------------------------------------------
  function drawX(x: number, y: number, r: number, color: string, alpha: number, lw: number): void {
    const g = shell.ctx;
    g.save();
    g.globalAlpha = alpha;
    g.strokeStyle = color;
    g.lineWidth = lw;
    g.lineCap = 'round';
    g.shadowColor = color;
    g.shadowBlur = lw * 2.2;
    g.beginPath();
    g.moveTo(x - r, y - r);
    g.lineTo(x + r, y + r);
    g.moveTo(x + r, y - r);
    g.lineTo(x - r, y + r);
    g.stroke();
    g.restore();
  }
  function drawO(x: number, y: number, r: number, color: string, alpha: number, lw: number): void {
    const g = shell.ctx;
    g.save();
    g.globalAlpha = alpha;
    g.strokeStyle = color;
    g.lineWidth = lw;
    g.shadowColor = color;
    g.shadowBlur = lw * 2.2;
    g.beginPath();
    g.arc(x, y, r, 0, TAU);
    g.stroke();
    g.restore();
  }

  function drawCellGlyph(b: number, c: number, alpha: number): void {
    const v = state.cells[b * 9 + c];
    if (!v) return;
    const p = cellCenter(b, c);
    let r = S9 * 0.28;
    const lw = S9 * 0.1;
    if (lastMove && lastMove.b === b && lastMove.c === c) r *= 0.55 + 0.45 * lastPop;
    const col = v === 1 ? X_C : O_C;
    if (v === 1) drawX(p.x, p.y, r, col, alpha, lw);
    else drawO(p.x, p.y, r * 0.9, col, alpha, lw);
  }

  function drawBoardResult(b: number): void {
    const bw = state.bwin[b];
    if (!bw) return;
    const g = shell.ctx;
    const r = boardRect(b);
    if (bw === 3) {
      g.save();
      g.globalAlpha = 0.16;
      g.fillStyle = '#64748b';
      roundRect(g, r.x + 3, r.y + 3, r.w - 6, r.h - 6, 10);
      g.fill();
      g.restore();
      return;
    }
    const col = bw === 1 ? X_C : O_C;
    const anim = boardWinAnim[b];
    const ease = 1 - (1 - anim) * (1 - anim);
    g.save();
    g.globalAlpha = 0.1 * anim;
    g.fillStyle = col;
    roundRect(g, r.x + 3, r.y + 3, r.w - 6, r.h - 6, 10);
    g.fill();
    g.restore();
    const gr = r.w * 0.3 * ease;
    const lw = r.w * 0.05;
    if (bw === 1) drawX(r.x + r.w / 2, r.y + r.h / 2, gr, col, 0.9 * anim, lw);
    else drawO(r.x + r.w / 2, r.y + r.h / 2, gr, col, 0.9 * anim, lw);
  }

  function drawLastRing(): void {
    if (!lastMove) return;
    const g = shell.ctx;
    const { b, c } = lastMove;
    const col = state.cells[b * 9 + c] === 1 ? X_SOFT : O_SOFT;
    const col0 = (b % 3) * 3 + (c % 3);
    const row0 = ((b / 3) | 0) * 3 + ((c / 3) | 0);
    const x0 = ORIGIN_X + col0 * S9;
    const y0 = ORIGIN_Y + row0 * S9;
    g.save();
    g.globalAlpha = 0.32 + 0.28 * (0.5 + 0.5 * Math.sin(time * 5));
    g.strokeStyle = col;
    g.lineWidth = 2;
    g.shadowColor = col;
    g.shadowBlur = 10;
    roundRect(g, x0 + 4, y0 + 4, S9 - 8, S9 - 8, 8);
    g.stroke();
    g.restore();
  }

  function hudInfo(): { text: string; mark: number; color: string } {
    const m = state.metaWinner;
    if (m === 3) return { text: 'Draw game', mark: 0, color: '#cbd5e1' };
    if (m) {
      let text: string;
      if (online) text = m === myTurn ? 'You win!' : 'You lose';
      else if (solo) text = m === 1 ? 'You win!' : 'CPU wins';
      else text = m === 1 ? 'X wins!' : 'O wins!';
      return { text, mark: m, color: m === 1 ? X_C : O_C };
    }
    const you = state.turn === 1 ? X_C : O_C;
    let text: string;
    if (online) text = state.turn === myTurn ? 'Your move' : 'Opponent’s move';
    else if (solo) text = state.turn === 2 ? 'CPU thinking…' : 'Your move';
    else text = state.turn === 1 ? 'X to move' : 'O to move';
    if (state.activeBoard === -1) text += ' · play anywhere';
    return { text, mark: state.turn, color: you };
  }

  // --- Render ------------------------------------------------------------
  function render(): void {
    const g = shell.ctx;
    g.save();
    if (shake > 0) g.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);

    // Backdrop panel for depth.
    g.fillStyle = 'rgba(148,180,255,0.03)';
    roundRect(g, ORIGIN_X - 12, ORIGIN_Y - 12, BOARD + 24, BOARD + 24, 20);
    g.fill();

    const pulse = 0.5 + 0.5 * Math.sin(time * 4);

    // Playable-board highlights.
    for (let b = 0; b < 9; b++) {
      if (!isActive(b)) continue;
      const r = boardRect(b);
      const col = state.turn === 1 ? X_C : O_C;
      const boost = nudge > 0 ? 0.12 * (nudge / NUDGE_T) : 0;
      g.save();
      g.globalAlpha = 0.08 + 0.05 * pulse + boost;
      g.fillStyle = col;
      roundRect(g, r.x + 3, r.y + 3, r.w - 6, r.h - 6, 10);
      g.fill();
      g.restore();
    }

    // Thin cell grid (skip the meta separators — drawn thick below).
    g.strokeStyle = 'rgba(148,163,184,0.16)';
    g.lineWidth = 1;
    g.beginPath();
    for (let i = 1; i < 9; i++) {
      if (i % 3 === 0) continue;
      const p = ORIGIN_X + i * S9;
      g.moveTo(p, ORIGIN_Y);
      g.lineTo(p, ORIGIN_Y + BOARD);
      const q = ORIGIN_Y + i * S9;
      g.moveTo(ORIGIN_X, q);
      g.lineTo(ORIGIN_X + BOARD, q);
    }
    g.stroke();

    // Small glyphs (faded inside resolved boards).
    for (let b = 0; b < 9; b++) {
      const bw = state.bwin[b];
      const a = bw === 0 ? 1 : bw === 3 ? 0.32 : 0.14;
      for (let c = 0; c < 9; c++) drawCellGlyph(b, c, a);
    }

    drawLastRing();
    for (let b = 0; b < 9; b++) drawBoardResult(b);

    // Thick meta separators.
    withGlow(g, FRAME, 8, () => {
      g.strokeStyle = 'rgba(159,180,255,0.55)';
      g.lineWidth = 5;
      g.lineCap = 'round';
      g.beginPath();
      for (let i = 1; i < 3; i++) {
        const p = ORIGIN_X + i * S3;
        g.moveTo(p, ORIGIN_Y);
        g.lineTo(p, ORIGIN_Y + BOARD);
        const q = ORIGIN_Y + i * S3;
        g.moveTo(ORIGIN_X, q);
        g.lineTo(ORIGIN_X + BOARD, q);
      }
      g.stroke();
    });

    // Outer frame — tinted by the winner once the game ends.
    const frameCol =
      state.metaWinner === 0
        ? FRAME
        : state.metaWinner === 3
          ? '#94a3b8'
          : state.metaWinner === 1
            ? X_C
            : O_C;
    withGlow(g, frameCol, 12, () => {
      g.strokeStyle = frameCol;
      g.lineWidth = 3;
      roundRect(g, ORIGIN_X, ORIGIN_Y, BOARD, BOARD, 14);
      g.stroke();
    });

    // Meta-winning line, drawn on with a sweep.
    if (metaLine) {
      const a = boardCenter(metaLine[0]);
      const z = boardCenter(metaLine[2]);
      const t = metaLineAnim;
      const col = state.metaWinner === 1 ? X_C : O_C;
      withGlow(g, col, 20, () => {
        g.strokeStyle = col;
        g.lineWidth = 10;
        g.lineCap = 'round';
        g.beginPath();
        g.moveTo(a.x, a.y);
        g.lineTo(a.x + (z.x - a.x) * t, a.y + (z.y - a.y) * t);
        g.stroke();
      });
    }

    g.restore();

    // HUD (steady — outside the shake transform).
    const hud = hudInfo();
    g.font = `600 26px ${FONT}`;
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    const tw = g.measureText(hud.text).width;
    const gap = hud.mark ? 36 : 0;
    const startX = (W - (tw + gap)) / 2;
    const cy = HUD_H / 2;
    if (hud.mark) {
      const mc = hud.mark === 1 ? X_C : O_C;
      if (hud.mark === 1) drawX(startX + 12, cy, 10, mc, 1, 3);
      else drawO(startX + 12, cy, 10, mc, 1, 3);
    }
    g.fillStyle = hud.color;
    g.fillText(hud.text, startX + gap, cy);
  }

  // --- Match lifecycle ---------------------------------------------------
  function resetBoard(): void {
    state.cells.fill(0);
    state.bwin.fill(0);
    state.turn = 1;
    state.activeBoard = -1;
    state.metaWinner = 0;
    lastMove = null;
    lastPop = 1;
    metaLine = null;
    metaLineAnim = 0;
    boardWinAnim.fill(0);
    aiPending = false;
    aiTimer = 0;
    nudge = 0;
    particles.clear();
  }

  function newGame(): void {
    resetBoard();
    overlay.hide();
    phase = 'play';
    shell.audio.resume();
  }

  function showStart(): void {
    overlay.panel({
      title: 'Ultimate Tic-Tac-Toe',
      subtitle: solo ? 'You are X. Outwit the CPU.' : 'Hot-seat duel — X vs O.',
      lines: [
        'Your cell decides which board your rival plays next.',
        'Win a small board to claim it; line up three boards to win.',
        'Glowing boards are the legal ones · Esc restarts.',
      ],
      buttons: [{ label: 'Play', primary: true, key: 'Enter', onClick: newGame }],
    });
  }

  function showOver(): void {
    const m = state.metaWinner;
    let title: string;
    if (m === 3) title = 'Draw game';
    else if (online) title = m === myTurn ? 'You win! 🎉' : 'You lose';
    else if (solo) title = m === 1 ? 'You win! 🎉' : 'CPU wins';
    else title = m === 1 ? 'X wins! 🎉' : 'O wins! 🎉';

    const buttons: { label: string; onClick: () => void; primary?: boolean; key?: string }[] = [];
    if (!online) {
      buttons.push({ label: 'Play again', primary: true, key: 'Enter', onClick: newGame });
    } else if (net!.isHost) {
      buttons.push({
        label: 'Rematch',
        primary: true,
        key: 'Enter',
        onClick: () => {
          newGame();
          net!.send({ t: 'reset' });
        },
      });
    }
    buttons.push({ label: 'Exit', onClick: () => ctx.exit() });

    const base = `Boards  ${boardsWon(1)} — ${boardsWon(2)}`;
    overlay.panel({
      title,
      subtitle: online && !net!.isHost ? `${base} · Waiting for host…` : base,
      buttons,
    });
  }

  function showPeerLeft(): void {
    phase = 'over';
    overlay.panel({
      title: 'Opponent left',
      subtitle: 'The other player disconnected.',
      buttons: [{ label: 'Exit', primary: true, onClick: () => ctx.exit() }],
    });
  }

  // --- Input -------------------------------------------------------------
  function onPointer(e: PointerEvent): void {
    if (phase !== 'play') return;
    if (solo && (state.turn === 2 || aiPending)) return; // ignore during AI turn
    if (online && state.turn !== myTurn) return; // not your turn
    shell.audio.resume();
    const { x, y } = shell.surface.toLocal(e);
    const cell = hit(x, y);
    if (!cell) return;
    const { b, c } = cell;
    if (state.cells[b * 9 + c] !== 0) {
      shell.audio.blip(160);
      return;
    }
    if (!isPlayable(b)) {
      shell.audio.blip(180);
      overlay.toast('Play in a glowing board');
      nudge = NUDGE_T;
      return;
    }
    place(b, c, state.turn);
    if (online) net!.send({ t: 'move', b, c });
  }

  /** Apply a validated move received from the remote peer. */
  function applyRemoteMove(b: number, c: number): void {
    if (phase !== 'play') return;
    if (b < 0 || b > 8 || c < 0 || c > 8) return;
    if (state.cells[b * 9 + c] !== 0 || !isPlayable(b)) return;
    place(b, c, state.turn);
  }

  /** Reset to a fresh game and enter play (used by rematch/reset). */
  function startPlay(): void {
    resetBoard();
    overlay.hide();
    phase = 'play';
  }

  function onKey(e: KeyboardEvent): void {
    if (e.code === 'Escape') {
      e.preventDefault();
      if (online) {
        if (net!.isHost) {
          newGame();
          net!.send({ t: 'reset' });
        }
      } else newGame();
      return;
    }
    if ((e.code === 'Enter' || e.code === 'Space') && phase !== 'play') {
      e.preventDefault();
      if (online) {
        if (net!.isHost) {
          newGame();
          net!.send({ t: 'reset' });
        }
      } else newGame();
    }
  }

  shell.surface.canvas.addEventListener('pointerdown', onPointer);
  window.addEventListener('keydown', onKey);

  // Online wiring: relay moves + resets, watch presence.
  let offMsg: (() => void) | undefined;
  let offPres: (() => void) | undefined;
  if (net) {
    offMsg = net.onMessage((data) => {
      const m = data as { t?: string; b?: number; c?: number };
      if (m.t === 'move') applyRemoteMove(m.b! | 0, m.c! | 0);
      else if (m.t === 'reset') startPlay();
    });
    offPres = net.onPresence((count) => {
      if (count < 2 && phase !== 'over') showPeerLeft();
    });
  }

  shell.onUpdate(update);
  shell.onRender(render);
  shell.start();

  if (online) {
    // Both peers begin from the identical empty board; host (X) moves first.
    startPlay();
    shell.audio.resume();
    overlay.toast(myTurn === 1 ? 'You are X — your move' : 'You are O — X moves first', 2400);
  } else {
    showStart();
  }

  return {
    destroy() {
      shell.surface.canvas.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('keydown', onKey);
      offMsg?.();
      offPres?.();
      shell.destroy();
    },
  };
}
