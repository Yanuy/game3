/**
 * Lightweight particle system for juice: impacts, trails, explosions.
 * Pooled to avoid GC churn during play.
 */
import { TAU } from './math';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  drag: number;
  gravity: number;
  active: boolean;
}

export interface EmitOptions {
  count?: number;
  speed?: number;
  speedVar?: number;
  size?: number;
  sizeVar?: number;
  life?: number;
  lifeVar?: number;
  color?: string | string[];
  spread?: number; // radians; full circle by default
  angle?: number; // base direction
  drag?: number;
  gravity?: number;
}

export class Particles {
  private pool: Particle[] = [];
  private max: number;

  constructor(max = 600) {
    this.max = max;
  }

  private obtain(): Particle | null {
    for (const p of this.pool) if (!p.active) return p;
    if (this.pool.length < this.max) {
      const p: Particle = {
        x: 0, y: 0, vx: 0, vy: 0, life: 0, maxLife: 1,
        size: 1, color: '#fff', drag: 0, gravity: 0, active: false,
      };
      this.pool.push(p);
      return p;
    }
    return null;
  }

  emit(x: number, y: number, opts: EmitOptions = {}): void {
    const {
      count = 12,
      speed = 120,
      speedVar = 60,
      size = 3,
      sizeVar = 2,
      life = 0.6,
      lifeVar = 0.3,
      color = '#fff',
      spread = TAU,
      angle = 0,
      drag = 2.5,
      gravity = 0,
    } = opts;

    for (let i = 0; i < count; i++) {
      const p = this.obtain();
      if (!p) break;
      const a = angle + (Math.random() - 0.5) * spread;
      const sp = speed + (Math.random() - 0.5) * 2 * speedVar;
      p.x = x;
      p.y = y;
      p.vx = Math.cos(a) * sp;
      p.vy = Math.sin(a) * sp;
      p.maxLife = Math.max(0.05, life + (Math.random() - 0.5) * 2 * lifeVar);
      p.life = p.maxLife;
      p.size = Math.max(0.5, size + (Math.random() - 0.5) * 2 * sizeVar);
      p.color = Array.isArray(color) ? color[(Math.random() * color.length) | 0] : color;
      p.drag = drag;
      p.gravity = gravity;
      p.active = true;
    }
  }

  update(dt: number): void {
    for (const p of this.pool) {
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        continue;
      }
      const d = 1 - p.drag * dt;
      p.vx *= d > 0 ? d : 0;
      p.vy *= d > 0 ? d : 0;
      p.vy += p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
  }

  render(ctx: CanvasRenderingContext2D): void {
    ctx.save();
    for (const p of this.pool) {
      if (!p.active) continue;
      const t = p.life / p.maxLife;
      ctx.globalAlpha = t;
      ctx.fillStyle = p.color;
      const s = p.size * t;
      ctx.fillRect(p.x - s / 2, p.y - s / 2, s, s);
    }
    ctx.restore();
  }

  clear(): void {
    for (const p of this.pool) p.active = false;
  }

  get activeCount(): number {
    let n = 0;
    for (const p of this.pool) if (p.active) n++;
    return n;
  }
}
