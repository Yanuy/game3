/**
 * Shared game shell. Wires together the surface, loop, input, particles and
 * overlay so each game only writes its own update/render logic. Returns a
 * GameHandle-compatible object.
 */
import {
  Surface,
  Keyboard,
  Overlay,
  Particles,
  GameLoop,
  audioBus,
} from '@/engine';
import type { AudioBus } from '@/engine';

export interface ShellOptions {
  /** Fixed design resolution (letterboxed). Omit for fill mode. */
  design?: { width: number; height: number };
  /** Background color cleared each frame. */
  background?: string;
  /** Simulation frequency. Default 60. */
  hz?: number;
  /** Prevent-default keys beyond the engine defaults. */
  preventKeys?: string[];
}

export class GameShell {
  readonly surface: Surface;
  readonly keyboard: Keyboard;
  readonly overlay: Overlay;
  readonly particles: Particles;
  readonly audio: AudioBus = audioBus;
  private loop: GameLoop;
  private updateFn: (dt: number) => void = () => {};
  private renderFn: (alpha: number) => void = () => {};
  private _paused = false;
  private background?: string;

  constructor(root: HTMLElement, opts: ShellOptions = {}) {
    this.background = opts.background;
    this.surface = new Surface(root, { design: opts.design });
    this.keyboard = new Keyboard({
      preventDefault: [
        'ArrowUp',
        'ArrowDown',
        'ArrowLeft',
        'ArrowRight',
        'Space',
        'KeyW',
        'KeyA',
        'KeyS',
        'KeyD',
        ...(opts.preventKeys ?? []),
      ],
    });
    this.overlay = new Overlay(root);
    this.particles = new Particles();

    this.loop = new GameLoop(
      {
        update: (dt) => {
          if (!this._paused) {
            this.updateFn(dt);
            this.particles.update(dt);
          }
          this.keyboard.flush();
        },
        render: () => {
          this.surface.clear(this.background);
          this.renderFn(0);
          this.particles.render(this.surface.ctx);
        },
      },
      { hz: opts.hz },
    );
  }

  get ctx(): CanvasRenderingContext2D {
    return this.surface.ctx;
  }
  get width(): number {
    return this.surface.width;
  }
  get height(): number {
    return this.surface.height;
  }
  get paused(): boolean {
    return this._paused;
  }

  onUpdate(fn: (dt: number) => void): void {
    this.updateFn = fn;
  }
  onRender(fn: (alpha: number) => void): void {
    this.renderFn = fn;
  }

  setPaused(p: boolean): void {
    this._paused = p;
  }

  start(): void {
    this.loop.start();
  }
  stop(): void {
    this.loop.stop();
  }

  destroy(): void {
    this.loop.stop();
    this.overlay.destroy();
    this.keyboard.destroy();
    this.surface.destroy();
    this.particles.clear();
  }
}

/** Read a persisted high score for a game id. */
export function readBest(id: string): number {
  try {
    return Number(localStorage.getItem(`arcadia.score.${id}`) ?? '0');
  } catch {
    return 0;
  }
}
