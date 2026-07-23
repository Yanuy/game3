/**
 * Canvas surface with crisp DPR-aware rendering and two layout modes:
 *
 *  - "fixed"  : you pick a design resolution (e.g. 960x540); the canvas is
 *               letterboxed to fit the container and all drawing happens in
 *               design coordinates regardless of screen size. Ideal for
 *               arcade games that want a stable playfield.
 *  - "fill"   : the canvas fills the container; you draw in CSS pixels and
 *               react to size changes via `onResize`.
 */
export interface SurfaceOptions {
  /** Design resolution → enables fixed/letterbox mode. */
  design?: { width: number; height: number };
  /** Cap the device pixel ratio (perf). Default 2. */
  maxDpr?: number;
  /** CSS class applied to the canvas element. */
  className?: string;
}

export class Surface {
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  /** Logical width in the coordinate system you draw with. */
  width = 0;
  /** Logical height in the coordinate system you draw with. */
  height = 0;

  private container: HTMLElement;
  private design?: { width: number; height: number };
  private maxDpr: number;
  private ro: ResizeObserver;
  private resizeCbs = new Set<(w: number, h: number) => void>();

  constructor(container: HTMLElement, opts: SurfaceOptions = {}) {
    this.container = container;
    this.design = opts.design;
    this.maxDpr = opts.maxDpr ?? 2;

    this.canvas = document.createElement('canvas');
    this.canvas.className = opts.className ?? 'game-canvas';
    const ctx = this.canvas.getContext('2d', { alpha: true });
    if (!ctx) throw new Error('2D canvas context unavailable');
    this.ctx = ctx;
    container.appendChild(this.canvas);

    this.ro = new ResizeObserver(() => this.layout());
    this.ro.observe(container);
    this.layout();
  }

  private layout(): void {
    const rect = this.container.getBoundingClientRect();
    const cw = Math.max(1, rect.width);
    const ch = Math.max(1, rect.height);
    const dpr = Math.min(window.devicePixelRatio || 1, this.maxDpr);

    if (this.design) {
      const { width: dw, height: dh } = this.design;
      const scale = Math.min(cw / dw, ch / dh);
      const cssW = dw * scale;
      const cssH = dh * scale;
      this.canvas.style.width = `${cssW}px`;
      this.canvas.style.height = `${cssH}px`;
      this.canvas.width = Math.round(cssW * dpr);
      this.canvas.height = Math.round(cssH * dpr);
      this.width = dw;
      this.height = dh;
      this.ctx.setTransform(this.canvas.width / dw, 0, 0, this.canvas.height / dh, 0, 0);
    } else {
      this.canvas.style.width = `${cw}px`;
      this.canvas.style.height = `${ch}px`;
      this.canvas.width = Math.round(cw * dpr);
      this.canvas.height = Math.round(ch * dpr);
      this.width = cw;
      this.height = ch;
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    for (const cb of this.resizeCbs) cb(this.width, this.height);
  }

  onResize(cb: (w: number, h: number) => void): () => void {
    this.resizeCbs.add(cb);
    return () => this.resizeCbs.delete(cb);
  }

  /**
   * Convert a pointer event's client coordinates into the surface's logical
   * (design) coordinate system — handy for click/tap based games.
   */
  toLocal(e: { clientX: number; clientY: number }): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * this.width;
    const y = ((e.clientY - rect.top) / rect.height) * this.height;
    return { x, y };
  }

  clear(color?: string): void {
    const { ctx } = this;
    if (color) {
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, this.width, this.height);
    } else {
      ctx.clearRect(0, 0, this.width, this.height);
    }
  }

  destroy(): void {
    this.ro.disconnect();
    this.resizeCbs.clear();
    this.canvas.remove();
  }
}

// --- Drawing helpers ------------------------------------------------------

export function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/** Draw a filled circle. */
export function circle(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.closePath();
}

/** Run a draw callback with a neon glow, then restore. */
export function withGlow(
  ctx: CanvasRenderingContext2D,
  color: string,
  blur: number,
  draw: () => void,
): void {
  ctx.save();
  ctx.shadowColor = color;
  ctx.shadowBlur = blur;
  draw();
  ctx.restore();
}
