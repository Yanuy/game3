/**
 * Input handling: keyboard (layout-independent via `event.code`), gamepads,
 * and a light touch-button helper. Edge state (`justPressed`/`justReleased`)
 * is valid until `flush()` is called — call it at the END of each sim step.
 */

const DEFAULT_PREVENT = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Space',
  'Tab',
]);

export class Keyboard {
  private readonly down = new Set<string>();
  private readonly pressed = new Set<string>();
  private readonly released = new Set<string>();
  private readonly prevent: Set<string>;
  private target: Window | HTMLElement;

  constructor(opts: { preventDefault?: Iterable<string>; target?: Window | HTMLElement } = {}) {
    this.prevent = new Set(opts.preventDefault ?? DEFAULT_PREVENT);
    this.target = opts.target ?? window;
    this.target.addEventListener('keydown', this.onKeyDown as EventListener);
    this.target.addEventListener('keyup', this.onKeyUp as EventListener);
    window.addEventListener('blur', this.onBlur);
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (this.prevent.has(e.code)) e.preventDefault();
    if (e.repeat) return;
    if (!this.down.has(e.code)) this.pressed.add(e.code);
    this.down.add(e.code);
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.down.delete(e.code);
    this.released.add(e.code);
  };

  private onBlur = (): void => {
    // Releasing everything on blur avoids "stuck keys" when focus is lost.
    this.down.clear();
  };

  isDown(...codes: string[]): boolean {
    return codes.some((c) => this.down.has(c));
  }

  justPressed(...codes: string[]): boolean {
    return codes.some((c) => this.pressed.has(c));
  }

  justReleased(...codes: string[]): boolean {
    return codes.some((c) => this.released.has(c));
  }

  /** Returns -1, 0 or +1 based on which of two keys is held. */
  axis(neg: string[], pos: string[]): number {
    return (this.isDown(...pos) ? 1 : 0) - (this.isDown(...neg) ? 1 : 0);
  }

  /** Clear per-step edge state. Call after each update. */
  flush(): void {
    this.pressed.clear();
    this.released.clear();
  }

  anyPressed(): boolean {
    return this.pressed.size > 0;
  }

  destroy(): void {
    this.target.removeEventListener('keydown', this.onKeyDown as EventListener);
    this.target.removeEventListener('keyup', this.onKeyUp as EventListener);
    window.removeEventListener('blur', this.onBlur);
    this.down.clear();
    this.pressed.clear();
    this.released.clear();
  }
}

export interface GamepadState {
  connected: boolean;
  axes: readonly number[];
  buttons: readonly boolean[];
  buttonValues: readonly number[];
}

/** Thin wrapper over the Gamepad API; poll `read(index)` each frame. */
export class Gamepads {
  read(index: number): GamepadState {
    const pads = navigator.getGamepads?.() ?? [];
    const gp = pads[index];
    if (!gp) {
      return { connected: false, axes: [], buttons: [], buttonValues: [] };
    }
    return {
      connected: true,
      axes: gp.axes.slice(),
      buttons: gp.buttons.map((b) => b.pressed),
      buttonValues: gp.buttons.map((b) => b.value),
    };
  }

  count(): number {
    return (navigator.getGamepads?.() ?? []).filter(Boolean).length;
  }
}

/**
 * On-screen touch button. Renders nothing itself — you pass a DOM element and
 * it reports held state, deduped across touch + mouse. Good for mobile HUDs.
 */
export class TouchButton {
  private _held = false;

  constructor(el: HTMLElement) {
    const on = (e: Event) => {
      e.preventDefault();
      this._held = true;
      el.classList.add('is-active');
    };
    const off = () => {
      this._held = false;
      el.classList.remove('is-active');
    };
    el.addEventListener('touchstart', on, { passive: false });
    el.addEventListener('touchend', off);
    el.addEventListener('touchcancel', off);
    el.addEventListener('mousedown', on);
    el.addEventListener('mouseup', off);
    el.addEventListener('mouseleave', off);
    this.cleanup = () => {
      el.removeEventListener('touchstart', on);
      el.removeEventListener('touchend', off);
      el.removeEventListener('touchcancel', off);
      el.removeEventListener('mousedown', on);
      el.removeEventListener('mouseup', off);
      el.removeEventListener('mouseleave', off);
    };
  }

  get held(): boolean {
    return this._held;
  }

  cleanup: () => void;
}
