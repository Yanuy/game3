/**
 * DOM overlay for in-game menus (start / pause / game-over) and HUD.
 * Sits above the canvas. Keeps game UI accessible (real buttons, focusable)
 * instead of hit-testing canvas rectangles.
 */
export interface OverlayButton {
  label: string;
  onClick: () => void;
  primary?: boolean;
  key?: string; // keyboard shortcut hint, e.g. "Enter"
}

export interface PanelSpec {
  title?: string;
  subtitle?: string;
  /** Extra informational lines (e.g. controls, scores). */
  lines?: string[];
  buttons?: OverlayButton[];
  /** If true, dim the backdrop. Default true. */
  dim?: boolean;
}

export class Overlay {
  readonly root: HTMLDivElement;
  private panelEl: HTMLDivElement | null = null;
  private toastEl: HTMLDivElement | null = null;
  private toastTimer = 0;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'game-overlay';
    parent.appendChild(this.root);
  }

  panel(spec: PanelSpec): void {
    this.hide();
    const dim = spec.dim ?? true;
    const wrap = document.createElement('div');
    wrap.className = 'overlay-scrim' + (dim ? ' is-dim' : '');

    const panel = document.createElement('div');
    panel.className = 'overlay-panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');

    if (spec.title) {
      const h = document.createElement('h2');
      h.className = 'overlay-title';
      h.textContent = spec.title;
      panel.appendChild(h);
    }
    if (spec.subtitle) {
      const p = document.createElement('p');
      p.className = 'overlay-subtitle';
      p.textContent = spec.subtitle;
      panel.appendChild(p);
    }
    if (spec.lines?.length) {
      const ul = document.createElement('div');
      ul.className = 'overlay-lines';
      for (const line of spec.lines) {
        const el = document.createElement('div');
        el.className = 'overlay-line';
        el.textContent = line;
        ul.appendChild(el);
      }
      panel.appendChild(ul);
    }
    if (spec.buttons?.length) {
      const row = document.createElement('div');
      row.className = 'overlay-buttons';
      for (const b of spec.buttons) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'overlay-btn' + (b.primary ? ' is-primary' : '');
        btn.textContent = b.label;
        if (b.key) {
          const kbd = document.createElement('span');
          kbd.className = 'overlay-key';
          kbd.textContent = b.key;
          btn.appendChild(kbd);
        }
        btn.addEventListener('click', () => b.onClick());
        row.appendChild(btn);
      }
      panel.appendChild(row);
    }

    wrap.appendChild(panel);
    this.root.appendChild(wrap);
    this.panelEl = wrap;
    // Focus the primary (or first) button for keyboard users.
    const focusBtn = panel.querySelector<HTMLButtonElement>('.overlay-btn.is-primary') ??
      panel.querySelector<HTMLButtonElement>('.overlay-btn');
    focusBtn?.focus();
  }

  hide(): void {
    if (this.panelEl) {
      this.panelEl.remove();
      this.panelEl = null;
    }
  }

  get isOpen(): boolean {
    return this.panelEl !== null;
  }

  toast(msg: string, ms = 1400): void {
    if (!this.toastEl) {
      this.toastEl = document.createElement('div');
      this.toastEl.className = 'game-toast';
      this.root.appendChild(this.toastEl);
    }
    this.toastEl.textContent = msg;
    this.toastEl.classList.add('is-shown');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastEl?.classList.remove('is-shown');
    }, ms);
  }

  destroy(): void {
    clearTimeout(this.toastTimer);
    this.root.remove();
  }
}
