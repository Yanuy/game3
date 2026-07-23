/**
 * Fixed-timestep game loop with interpolation.
 *
 * The simulation advances in fixed steps (default 60 Hz) so gameplay is
 * deterministic and frame-rate independent — important for netcode and
 * consistent physics. Rendering happens once per animation frame with an
 * `alpha` value for interpolating between the previous and current states.
 */
export interface LoopCallbacks {
  /** Advance the simulation by a fixed `dt` (seconds). */
  update: (dt: number) => void;
  /** Draw the world. `alpha` in [0,1] interpolates between sim steps. */
  render: (alpha: number) => void;
  /** Optional hook fired ~once per second with the measured FPS. */
  onFps?: (fps: number) => void;
}

export interface LoopOptions {
  /** Simulation frequency in Hz. Default 60. */
  hz?: number;
  /** Max simulation steps per frame (spiral-of-death guard). Default 5. */
  maxSteps?: number;
}

export class GameLoop {
  private readonly step: number;
  private readonly maxSteps: number;
  private readonly cb: LoopCallbacks;

  private rafId = 0;
  private running = false;
  private accumulator = 0;
  private lastTime = 0;

  private fpsFrames = 0;
  private fpsElapsed = 0;

  constructor(cb: LoopCallbacks, opts: LoopOptions = {}) {
    this.cb = cb;
    this.step = 1 / (opts.hz ?? 60);
    this.maxSteps = opts.maxSteps ?? 5;
  }

  get isRunning(): boolean {
    return this.running;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastTime = performance.now();
    this.accumulator = 0;
    this.rafId = requestAnimationFrame(this.frame);
  }

  stop(): void {
    this.running = false;
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.rafId = 0;
  }

  private frame = (now: number): void => {
    if (!this.running) return;
    this.rafId = requestAnimationFrame(this.frame);

    let frameTime = (now - this.lastTime) / 1000;
    this.lastTime = now;
    // Clamp huge gaps (e.g. tab was backgrounded) to avoid a burst of steps.
    if (frameTime > 0.25) frameTime = 0.25;

    this.accumulator += frameTime;

    let steps = 0;
    while (this.accumulator >= this.step && steps < this.maxSteps) {
      this.cb.update(this.step);
      this.accumulator -= this.step;
      steps++;
    }
    // If we hit the step cap, drop the remaining backlog to stay responsive.
    if (steps >= this.maxSteps) this.accumulator = 0;

    const alpha = this.accumulator / this.step;
    this.cb.render(alpha);

    if (this.cb.onFps) {
      this.fpsFrames++;
      this.fpsElapsed += frameTime;
      if (this.fpsElapsed >= 1) {
        this.cb.onFps(this.fpsFrames / this.fpsElapsed);
        this.fpsFrames = 0;
        this.fpsElapsed = 0;
      }
    }
  };
}
