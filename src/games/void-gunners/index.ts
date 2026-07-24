/**
 * Void Gunners — a neon twin-stick wave-survival shooter.
 *
 * Pilot a glowing gunship (or two, in co-op) around a bordered arena and hold
 * the line against escalating waves of drones, brutes and shooters. Movement is
 * velocity + friction; the guns AUTO-AIM at the nearest hostile so you can focus
 * on positioning. Kill brutes for floating power-ups. Score is shared; the run
 * ends when every gun is down. Solo (high score) and local 2-player co-op.
 */
import type { GameContext, GameHandle } from '@/engine/types';
import { GameShell, readBest } from '@/games/common';
import { TAU, clamp, lerp, circle, withGlow, roundRect, circlesOverlap } from '@/engine';

const GAME_ID = 'void-gunners';
const FONT = '"Space Grotesk", system-ui, sans-serif';

// ---- Arena --------------------------------------------------------------
const W = 960;
const H = 600;
const CX = W / 2;
const CY = H / 2;
const WALL = 16; // border inset; walls clamp everything inside
const AR_L = WALL;
const AR_T = WALL;
const AR_R = W - WALL;
const AR_B = H - WALL;

// ---- Player -------------------------------------------------------------
const SHIP_R = 13;
const ACCEL = 3000;
const FRICTION = 9.5; // terminal ≈ ACCEL/FRICTION
const MAX_SPD = 330;
const FIRE_CD = 0.18;
const RAPID_CD = 0.09;
const BULLET_SPD = 660;
const BULLET_LIFE = 1.0;
const BULLET_DMG = 1;
const IFRAME = 1.0;
const KNOCKBACK = 260;
const BUFF_TIME = 8;
const MAX_HP = 5;
const P1 = '#34d399';
const P2 = '#06b6d4';

// ---- Waves / enemies ----------------------------------------------------
const BANNER_TIME = 1.6;
const MAX_ONSCREEN = 20;
const SHAKE_MAX = 22;
const POWER_LIFE = 12;
const EB_LIFE = 3.4;

type Kind = 'chaser' | 'brute' | 'shooter';
type PowerKind = 'rapid' | 'triple' | 'heal';
type Phase = 'ready' | 'play' | 'over';

interface Ship {
  index: number;
  color: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  aim: number;
  cd: number;
  hp: number;
  alive: boolean;
  iFrames: number;
  flash: number;
  rapid: number;
  triple: number;
  thrust: boolean;
}

interface Enemy {
  kind: Kind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  hp: number;
  maxHp: number;
  speed: number;
  turn: number;
  worth: number;
  touch: number;
  color: string;
  flash: number;
  fireCd: number;
  spin: number;
  killed: boolean;
}

interface Bullet {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  owner: number;
  dmg: number;
}

interface EBullet {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
}

interface Power {
  x: number;
  y: number;
  kind: PowerKind;
  life: number;
  bob: number;
}

export default function createVoidGunners(ctx: GameContext): GameHandle {
  const shell = new GameShell(ctx.root, { design: { width: W, height: H }, background: '#05070e' });
  const { keyboard, overlay, particles, audio } = shell;
  const solo = ctx.mode !== 'local';

  let ships: Ship[] = [];
  let enemies: Enemy[] = [];
  let bullets: Bullet[] = [];
  let ebullets: EBullet[] = [];
  let powers: Power[] = [];
  let queue: Kind[] = [];

  let score = 0;
  let best = readBest(GAME_ID);
  let wave = 1;
  let phase: Phase = 'ready';
  let paused = false;
  let bannerTimer = 0;
  let spawnTimer = 0;
  let shake = 0;
  let time = 0;

  // Twinkling starfield for depth.
  const stars = Array.from({ length: 90 }, () => ({
    x: Math.random() * W,
    y: Math.random() * H,
    r: Math.random() * 1.4 + 0.35,
    tw: Math.random() * TAU,
  }));

  // ---- Setup ------------------------------------------------------------
  function makeShip(index: number, color: string, x: number, y: number): Ship {
    return {
      index,
      color,
      x,
      y,
      vx: 0,
      vy: 0,
      aim: -Math.PI / 2,
      cd: 0,
      hp: MAX_HP,
      alive: true,
      iFrames: 1.2,
      flash: 0,
      rapid: 0,
      triple: 0,
      thrust: false,
    };
  }

  function resetState(): void {
    ships = solo
      ? [makeShip(0, P1, CX, CY + 60)]
      : [makeShip(0, P1, CX - 90, CY + 60), makeShip(1, P2, CX + 90, CY + 60)];
    enemies = [];
    bullets = [];
    ebullets = [];
    powers = [];
    score = 0;
    wave = 1;
    bannerTimer = BANNER_TIME;
    spawnTimer = 0;
    shake = 0;
    queue = buildWave(1);
  }

  function buildWave(n: number): Kind[] {
    const chasers = 4 + (n - 1) * 2;
    const brutes = n >= 2 ? 1 + Math.floor((n - 2) / 2) : 0;
    const shooters = n >= 4 ? 1 + Math.floor((n - 4) / 2) : 0;
    const q: Kind[] = [];
    for (let i = 0; i < chasers; i++) q.push('chaser');
    for (let i = 0; i < brutes; i++) q.push('brute');
    for (let i = 0; i < shooters; i++) q.push('shooter');
    // Fisher–Yates so the types interleave as they drip in.
    for (let i = q.length - 1; i > 0; i--) {
      const j = (Math.random() * (i + 1)) | 0;
      [q[i], q[j]] = [q[j], q[i]];
    }
    return q;
  }

  function makeEnemy(kind: Kind, x: number, y: number): Enemy {
    const sMul = Math.min(1 + (wave - 1) * 0.05, 1.9);
    if (kind === 'brute') {
      const hp = 5 + Math.floor(wave * 0.9);
      return mkE(kind, x, y, 22, hp, 52 * sMul, 1.4, 45, 2, kindColor(kind), 0);
    }
    if (kind === 'shooter') {
      const hp = 2 + Math.floor(wave / 3);
      return mkE(kind, x, y, 15, hp, 74 * sMul, 2.2, 28, 1, kindColor(kind), 0.8 + Math.random() * 0.8);
    }
    const hp = 1 + Math.floor(wave / 4);
    return mkE(kind, x, y, 12, hp, 96 * sMul, 3.4, 10, 1, kindColor(kind), 0);
  }

  function mkE(
    kind: Kind,
    x: number,
    y: number,
    r: number,
    hp: number,
    speed: number,
    turn: number,
    worth: number,
    touch: number,
    color: string,
    fireCd: number,
  ): Enemy {
    return {
      kind,
      x,
      y,
      vx: 0,
      vy: 0,
      r,
      hp,
      maxHp: hp,
      speed,
      turn,
      worth,
      touch,
      color,
      flash: 0,
      fireCd,
      spin: Math.random() * TAU,
      killed: false,
    };
  }

  function kindColor(kind: Kind): string {
    return kind === 'brute' ? '#fb923c' : kind === 'shooter' ? '#c084fc' : '#f87171';
  }

  function spawnEnemy(kind: Kind): void {
    const m = 10;
    const side = (Math.random() * 4) | 0;
    let x: number;
    let y: number;
    if (side === 0) {
      x = AR_L + Math.random() * (AR_R - AR_L);
      y = AR_T + m;
    } else if (side === 1) {
      x = AR_R - m;
      y = AR_T + Math.random() * (AR_B - AR_T);
    } else if (side === 2) {
      x = AR_L + Math.random() * (AR_R - AR_L);
      y = AR_B - m;
    } else {
      x = AR_L + m;
      y = AR_T + Math.random() * (AR_B - AR_T);
    }
    enemies.push(makeEnemy(kind, x, y));
    particles.emit(x, y, { count: 8, speed: 90, color: [kindColor(kind), '#ffffff'], life: 0.4, size: 2 });
  }

  // ---- Queries ----------------------------------------------------------
  function nearestEnemy(x: number, y: number): Enemy | null {
    let found: Enemy | null = null;
    let bd = Infinity;
    for (const e of enemies) {
      if (e.killed) continue;
      const d = (e.x - x) * (e.x - x) + (e.y - y) * (e.y - y);
      if (d < bd) {
        bd = d;
        found = e;
      }
    }
    return found;
  }

  function nearestShip(x: number, y: number): Ship | null {
    let found: Ship | null = null;
    let bd = Infinity;
    for (const s of ships) {
      if (!s.alive) continue;
      const d = (s.x - x) * (s.x - x) + (s.y - y) * (s.y - y);
      if (d < bd) {
        bd = d;
        found = s;
      }
    }
    return found;
  }

  // ---- Input ------------------------------------------------------------
  function readMove(i: number): { x: number; y: number } {
    if (solo) {
      return {
        x: keyboard.axis(['KeyA', 'ArrowLeft'], ['KeyD', 'ArrowRight']),
        y: keyboard.axis(['KeyW', 'ArrowUp'], ['KeyS', 'ArrowDown']),
      };
    }
    if (i === 0) return { x: keyboard.axis(['KeyA'], ['KeyD']), y: keyboard.axis(['KeyW'], ['KeyS']) };
    return { x: keyboard.axis(['ArrowLeft'], ['ArrowRight']), y: keyboard.axis(['ArrowUp'], ['ArrowDown']) };
  }

  function readFire(i: number): boolean {
    if (solo) return keyboard.isDown('Space', 'Enter');
    if (i === 0) return keyboard.isDown('Space');
    return keyboard.isDown('Enter');
  }

  // ---- Ship simulation --------------------------------------------------
  function stepShip(s: Ship, dt: number): void {
    if (!s.alive) return;
    s.iFrames = Math.max(0, s.iFrames - dt);
    s.flash = Math.max(0, s.flash - dt);
    s.rapid = Math.max(0, s.rapid - dt);
    s.triple = Math.max(0, s.triple - dt);

    const mv = readMove(s.index);
    let ax = mv.x;
    let ay = mv.y;
    const l = Math.hypot(ax, ay);
    if (l > 1) {
      ax /= l;
      ay /= l;
    }
    s.thrust = l > 0.1;
    s.vx += ax * ACCEL * dt;
    s.vy += ay * ACCEL * dt;
    const fr = Math.max(0, 1 - FRICTION * dt);
    s.vx *= fr;
    s.vy *= fr;
    const sp = Math.hypot(s.vx, s.vy);
    if (sp > MAX_SPD) {
      s.vx = (s.vx / sp) * MAX_SPD;
      s.vy = (s.vy / sp) * MAX_SPD;
    }
    s.x += s.vx * dt;
    s.y += s.vy * dt;

    if (s.x < AR_L + SHIP_R) {
      s.x = AR_L + SHIP_R;
      s.vx *= -0.3;
    } else if (s.x > AR_R - SHIP_R) {
      s.x = AR_R - SHIP_R;
      s.vx *= -0.3;
    }
    if (s.y < AR_T + SHIP_R) {
      s.y = AR_T + SHIP_R;
      s.vy *= -0.3;
    } else if (s.y > AR_B - SHIP_R) {
      s.y = AR_B - SHIP_R;
      s.vy *= -0.3;
    }

    // Auto-aim at the nearest hostile; hold last aim if the field is clear.
    const tgt = nearestEnemy(s.x, s.y);
    if (tgt) s.aim = Math.atan2(tgt.y - s.y, tgt.x - s.x);

    s.cd -= dt;
    if (tgt && readFire(s.index) && s.cd <= 0) fire(s);

    if (s.thrust && Math.random() < 0.5) {
      particles.emit(s.x - s.vx * 0.03, s.y - s.vy * 0.03, {
        count: 1,
        speed: 40,
        angle: Math.atan2(-s.vy, -s.vx),
        spread: 0.5,
        color: s.color,
        life: 0.25,
        size: 2.4,
        drag: 3,
      });
    }
  }

  function fire(s: Ship): void {
    const spread = s.triple > 0 ? [-0.2, 0, 0.2] : [0];
    for (const off of spread) {
      const a = s.aim + off;
      bullets.push({
        x: s.x + Math.cos(a) * (SHIP_R + 3),
        y: s.y + Math.sin(a) * (SHIP_R + 3),
        vx: Math.cos(a) * BULLET_SPD,
        vy: Math.sin(a) * BULLET_SPD,
        life: BULLET_LIFE,
        owner: s.index,
        dmg: BULLET_DMG,
      });
    }
    s.cd = s.rapid > 0 ? RAPID_CD : FIRE_CD;
    audio.shoot();
    particles.emit(s.x + Math.cos(s.aim) * (SHIP_R + 4), s.y + Math.sin(s.aim) * (SHIP_R + 4), {
      count: 4,
      speed: 160,
      speedVar: 70,
      angle: s.aim,
      spread: 0.5,
      color: [s.color, '#ffffff'],
      life: 0.16,
      size: 2.6,
      drag: 5,
    });
  }

  function damageShip(s: Ship, dmg: number, fx: number, fy: number): void {
    if (s.iFrames > 0 || !s.alive) return;
    s.hp -= dmg;
    s.iFrames = IFRAME;
    s.flash = 0.25;
    const ang = Math.atan2(s.y - fy, s.x - fx);
    s.vx += Math.cos(ang) * KNOCKBACK;
    s.vy += Math.sin(ang) * KNOCKBACK;
    shake = Math.min(SHAKE_MAX, shake + 8);
    audio.tone({ freq: 320, toFreq: 90, duration: 0.18, type: 'sawtooth', volume: 0.28 });
    particles.emit(s.x, s.y, { count: 12, speed: 190, color: [s.color, '#ffffff', '#fca5a5'], life: 0.4, size: 3 });
    if (s.hp <= 0) downShip(s);
  }

  function downShip(s: Ship): void {
    s.hp = 0;
    s.alive = false;
    audio.explosion();
    shake = Math.min(SHAKE_MAX, shake + 18);
    particles.emit(s.x, s.y, {
      count: 42,
      speed: 320,
      speedVar: 130,
      color: [s.color, '#ffffff'],
      life: 0.9,
      size: 4,
    });
    if (ships.every((sh) => !sh.alive)) gameOver();
  }

  // ---- Enemy simulation -------------------------------------------------
  function stepEnemy(e: Enemy, dt: number): void {
    e.flash = Math.max(0, e.flash - dt);
    e.spin += dt * (e.kind === 'brute' ? 1.1 : 2.6);
    const tgt = nearestShip(e.x, e.y);
    if (tgt) {
      const ang = Math.atan2(tgt.y - e.y, tgt.x - e.x);
      if (e.kind === 'shooter') {
        const d = Math.hypot(tgt.x - e.x, tgt.y - e.y);
        const move = d > 320 ? 1 : d < 210 ? -1 : 0;
        const strafe = move === 0 ? Math.sin(e.spin * 0.6) * e.speed * 0.55 : 0;
        const sa = ang + Math.PI / 2;
        e.vx = lerp(e.vx, Math.cos(ang) * e.speed * move + Math.cos(sa) * strafe, e.turn * dt);
        e.vy = lerp(e.vy, Math.sin(ang) * e.speed * move + Math.sin(sa) * strafe, e.turn * dt);
        e.fireCd -= dt;
        if (e.fireCd <= 0 && d < 520) {
          fireEnemy(e, ang);
          e.fireCd = clamp(1.7 - wave * 0.05, 0.85, 1.7);
        }
      } else {
        e.vx = lerp(e.vx, Math.cos(ang) * e.speed, e.turn * dt);
        e.vy = lerp(e.vy, Math.sin(ang) * e.speed, e.turn * dt);
      }
    }
    e.x = clamp(e.x + e.vx * dt, AR_L + e.r, AR_R - e.r);
    e.y = clamp(e.y + e.vy * dt, AR_T + e.r, AR_B - e.r);
  }

  function fireEnemy(e: Enemy, ang: number): void {
    const spd = Math.min(200 + wave * 5, 330);
    ebullets.push({
      x: e.x + Math.cos(ang) * e.r,
      y: e.y + Math.sin(ang) * e.r,
      vx: Math.cos(ang) * spd,
      vy: Math.sin(ang) * spd,
      life: EB_LIFE,
    });
    audio.tone({ freq: 220, toFreq: 150, duration: 0.12, type: 'square', volume: 0.13 });
    particles.emit(e.x, e.y, { count: 3, speed: 80, angle: ang, spread: 0.4, color: '#f0abfc', life: 0.2, size: 2 });
  }

  function hitEnemy(e: Enemy, b: Bullet): void {
    e.hp -= b.dmg;
    e.flash = 0.1;
    const a = Math.atan2(b.vy, b.vx);
    e.vx += Math.cos(a) * 40;
    e.vy += Math.sin(a) * 40;
    particles.emit(b.x, b.y, {
      count: 5,
      speed: 130,
      angle: a,
      spread: 1.2,
      color: [b.owner === 0 ? P1 : P2, '#ffffff'],
      life: 0.24,
      size: 2.5,
      drag: 4,
    });
    if (e.hp <= 0 && !e.killed) {
      e.killed = true;
      killEnemy(e);
    }
  }

  function killEnemy(e: Enemy): void {
    audio.explosion();
    const big = e.kind === 'brute';
    shake = Math.min(SHAKE_MAX, shake + (big ? 12 : 5));
    particles.emit(e.x, e.y, {
      count: big ? 34 : 18,
      speed: big ? 300 : 220,
      speedVar: 120,
      color: [e.color, '#ffffff', '#fde68a'],
      life: big ? 0.8 : 0.55,
      size: big ? 4 : 3,
      drag: 2.5,
    });
    addScore(e.worth);
    const chance = e.kind === 'brute' ? 0.6 : e.kind === 'shooter' ? 0.22 : 0.02;
    if (Math.random() < chance) dropPower(e.x, e.y);
  }

  function addScore(n: number): void {
    score += n;
    if (score > best) {
      best = score;
      ctx.reportScore?.(score);
    }
  }

  function dropPower(x: number, y: number): void {
    const r = Math.random();
    const kind: PowerKind = r < 0.4 ? 'heal' : r < 0.7 ? 'rapid' : 'triple';
    powers.push({ x, y, kind, life: POWER_LIFE, bob: Math.random() * TAU });
  }

  // ---- Projectiles ------------------------------------------------------
  function stepBullets(dt: number): void {
    const keep: Bullet[] = [];
    for (const b of bullets) {
      b.life -= dt;
      if (b.life <= 0) continue;
      const speed = Math.hypot(b.vx, b.vy);
      const steps = Math.max(1, Math.ceil((speed * dt) / 6)); // sub-step fast shots
      const h = dt / steps;
      let dead = false;
      for (let i = 0; i < steps && !dead; i++) {
        b.x += b.vx * h;
        b.y += b.vy * h;
        if (b.x < AR_L || b.x > AR_R || b.y < AR_T || b.y > AR_B) {
          particles.emit(clamp(b.x, AR_L, AR_R), clamp(b.y, AR_T, AR_B), {
            count: 4,
            speed: 90,
            color: b.owner === 0 ? P1 : P2,
            life: 0.2,
            size: 2,
          });
          dead = true;
          break;
        }
        for (const e of enemies) {
          if (e.killed) continue;
          if (circlesOverlap(b.x, b.y, 2.5, e.x, e.y, e.r)) {
            hitEnemy(e, b);
            dead = true;
            break;
          }
        }
      }
      if (!dead) keep.push(b);
    }
    bullets = keep;
  }

  function stepEBullets(dt: number): void {
    const keep: EBullet[] = [];
    for (const b of ebullets) {
      b.life -= dt;
      if (b.life <= 0) continue;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      if (b.x < AR_L || b.x > AR_R || b.y < AR_T || b.y > AR_B) continue;
      let hit = false;
      for (const s of ships) {
        if (!s.alive) continue;
        if (circlesOverlap(b.x, b.y, 5, s.x, s.y, SHIP_R)) {
          damageShip(s, 1, b.x, b.y);
          hit = true;
          break;
        }
      }
      if (!hit) keep.push(b);
    }
    ebullets = keep;
  }

  function stepPowers(dt: number): void {
    const keep: Power[] = [];
    for (const p of powers) {
      p.life -= dt;
      p.bob += dt * 3;
      if (p.life <= 0) continue;
      let taken = false;
      for (const s of ships) {
        if (!s.alive) continue;
        if (circlesOverlap(p.x, p.y, 12, s.x, s.y, SHIP_R + 2)) {
          applyPower(s, p.kind);
          taken = true;
          break;
        }
      }
      if (!taken) keep.push(p);
    }
    powers = keep;
  }

  function applyPower(s: Ship, kind: PowerKind): void {
    audio.pickup();
    particles.emit(s.x, s.y, { count: 16, speed: 170, color: [s.color, '#ffffff'], life: 0.5, size: 3 });
    if (kind === 'rapid') {
      s.rapid = BUFF_TIME;
      overlay.toast('Rapid Fire!');
    } else if (kind === 'triple') {
      s.triple = BUFF_TIME;
      overlay.toast('Triple Shot!');
    } else {
      s.hp = Math.min(MAX_HP, s.hp + 2);
      overlay.toast('Repair +2');
    }
  }

  // ---- Wave flow --------------------------------------------------------
  function contacts(): void {
    for (const e of enemies) {
      if (e.killed) continue;
      for (const s of ships) {
        if (!s.alive) continue;
        if (!circlesOverlap(s.x, s.y, SHIP_R, e.x, e.y, e.r)) continue;
        const ex = e.x;
        const ey = e.y;
        // Physically separate the enemy so it can't sit inside the ship.
        const ang = Math.atan2(e.y - s.y, e.x - s.x);
        const need = SHIP_R + e.r;
        e.x = s.x + Math.cos(ang) * need;
        e.y = s.y + Math.sin(ang) * need;
        e.vx += Math.cos(ang) * 60;
        e.vy += Math.sin(ang) * 60;
        damageShip(s, e.touch, ex, ey);
      }
    }
  }

  function nextWave(): void {
    wave++;
    bannerTimer = BANNER_TIME;
    spawnTimer = 0;
    queue = buildWave(wave);
    for (const s of ships) if (s.alive) s.hp = Math.min(MAX_HP, s.hp + 1);
    audio.win();
  }

  function gameOver(): void {
    if (phase !== 'play') return;
    phase = 'over';
    audio.fail();
    if (score > best) {
      best = score;
      ctx.reportScore?.(score);
    }
    showOver();
  }

  // ---- Update -----------------------------------------------------------
  function update(dt: number): void {
    if (shake > 0) shake = Math.max(0, shake - dt * 70);
    if (phase !== 'play') return;

    if (bannerTimer > 0) {
      bannerTimer -= dt;
    } else {
      spawnTimer -= dt;
      if (spawnTimer <= 0 && queue.length > 0 && enemies.length < MAX_ONSCREEN) {
        spawnEnemy(queue.shift()!);
        spawnTimer = clamp(0.85 - wave * 0.05, 0.3, 0.85);
      }
    }

    for (const s of ships) stepShip(s, dt);
    for (const e of enemies) stepEnemy(e, dt);
    contacts();
    stepBullets(dt);
    stepEBullets(dt);
    stepPowers(dt);
    enemies = enemies.filter((e) => !e.killed);

    // `phase` can flip to 'over' mid-frame if the last player just died — don't
    // roll into the next wave in that case.
    if (phase === 'play' && bannerTimer <= 0 && queue.length === 0 && enemies.length === 0) {
      nextWave();
    }
  }

  // ---- Render -----------------------------------------------------------
  function render(): void {
    time += 1 / 60;
    const g = shell.ctx;

    drawBackground(g);

    g.save();
    if (shake > 0) g.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
    drawBorder(g);
    for (const p of powers) drawPower(g, p);
    for (const b of ebullets) drawEBullet(g, b);
    for (const e of enemies) drawEnemy(g, e);
    for (const b of bullets) drawBullet(g, b);
    for (const s of ships) drawShip(g, s);
    g.restore();

    drawHUD(g);
    drawBanner(g);
  }

  function drawBackground(g: CanvasRenderingContext2D): void {
    g.save();
    // Subtle grid.
    g.strokeStyle = 'rgba(80,130,190,0.055)';
    g.lineWidth = 1;
    g.beginPath();
    for (let x = 0; x <= W; x += 48) {
      g.moveTo(x, 0);
      g.lineTo(x, H);
    }
    for (let y = 0; y <= H; y += 48) {
      g.moveTo(0, y);
      g.lineTo(W, y);
    }
    g.stroke();
    // Twinkling stars.
    g.fillStyle = '#9fd8ff';
    for (const s of stars) {
      g.globalAlpha = 0.25 + 0.5 * (0.5 + 0.5 * Math.sin(time * 2 + s.tw));
      g.fillRect(s.x, s.y, s.r, s.r);
    }
    g.globalAlpha = 1;
    // Vignette.
    const vg = g.createRadialGradient(CX, CY, 200, CX, CY, 560);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.5)');
    g.fillStyle = vg;
    g.fillRect(0, 0, W, H);
    g.restore();
  }

  function drawBorder(g: CanvasRenderingContext2D): void {
    withGlow(g, '#5eead4', 14, () => {
      g.strokeStyle = 'rgba(94,234,212,0.45)';
      g.lineWidth = 2;
      roundRect(g, WALL, WALL, W - WALL * 2, H - WALL * 2, 16);
      g.stroke();
    });
  }

  function drawShip(g: CanvasRenderingContext2D, s: Ship): void {
    if (!s.alive) return;
    g.save();
    g.translate(s.x, s.y);
    if (s.iFrames > 0 && Math.floor(time * 20) % 2 === 0) g.globalAlpha = 0.35;
    const sp = Math.hypot(s.vx, s.vy);
    if (sp > 40) {
      g.save();
      g.rotate(Math.atan2(s.vy, s.vx));
      g.fillStyle = 'rgba(94,234,212,0.55)';
      g.beginPath();
      g.moveTo(-SHIP_R, 0);
      g.lineTo(-SHIP_R - 8 - Math.random() * 6, -3);
      g.lineTo(-SHIP_R - 8 - Math.random() * 6, 3);
      g.closePath();
      g.fill();
      g.restore();
    }
    g.rotate(s.aim);
    withGlow(g, s.color, 15, () => {
      g.fillStyle = s.flash > 0 ? '#ffffff' : s.color;
      g.beginPath();
      g.moveTo(SHIP_R + 4, 0);
      g.lineTo(-SHIP_R, -SHIP_R * 0.85);
      g.lineTo(-SHIP_R * 0.4, 0);
      g.lineTo(-SHIP_R, SHIP_R * 0.85);
      g.closePath();
      g.fill();
    });
    g.fillStyle = 'rgba(255,255,255,0.9)';
    circle(g, SHIP_R * 0.1, 0, 2.4);
    g.fill();
    g.restore();
  }

  function drawEnemy(g: CanvasRenderingContext2D, e: Enemy): void {
    const base = e.flash > 0 ? '#ffffff' : e.color;
    g.save();
    g.translate(e.x, e.y);
    if (e.kind === 'chaser') {
      g.rotate(Math.atan2(e.vy, e.vx));
      withGlow(g, e.color, 12, () => {
        g.fillStyle = base;
        g.beginPath();
        g.moveTo(e.r + 2, 0);
        g.lineTo(-e.r, -e.r * 0.8);
        g.lineTo(-e.r * 0.3, 0);
        g.lineTo(-e.r, e.r * 0.8);
        g.closePath();
        g.fill();
      });
    } else if (e.kind === 'brute') {
      g.rotate(e.spin * 0.3);
      withGlow(g, e.color, 16, () => {
        g.fillStyle = base;
        poly(g, e.r, 6, 0);
        g.fill();
      });
      g.fillStyle = 'rgba(0,0,0,0.28)';
      poly(g, e.r * 0.55, 6, 0);
      g.fill();
    } else {
      const charging = e.fireCd < 0.35;
      g.rotate(e.spin * 0.5);
      withGlow(g, charging ? '#fde68a' : e.color, charging ? 20 : 12, () => {
        g.fillStyle = charging ? '#fde68a' : base;
        poly(g, e.r, 5, -Math.PI / 2);
        g.fill();
      });
    }
    g.restore();
    // HP ring for the tougher enemies.
    if (e.maxHp > 1 && e.hp > 0 && e.hp < e.maxHp) {
      g.strokeStyle = 'rgba(255,255,255,0.85)';
      g.lineWidth = 2.5;
      g.beginPath();
      g.arc(e.x, e.y, e.r + 5, -Math.PI / 2, -Math.PI / 2 + TAU * (e.hp / e.maxHp));
      g.stroke();
    }
  }

  function poly(g: CanvasRenderingContext2D, r: number, sides: number, rot: number): void {
    g.beginPath();
    for (let i = 0; i < sides; i++) {
      const a = rot + (i / sides) * TAU;
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r;
      if (i === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    }
    g.closePath();
  }

  function drawBullet(g: CanvasRenderingContext2D, b: Bullet): void {
    const col = b.owner === 0 ? P1 : P2;
    const a = Math.atan2(b.vy, b.vx);
    withGlow(g, col, 10, () => {
      g.strokeStyle = col;
      g.lineWidth = 3;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(b.x, b.y);
      g.lineTo(b.x - Math.cos(a) * 9, b.y - Math.sin(a) * 9);
      g.stroke();
    });
    g.fillStyle = '#ffffff';
    circle(g, b.x, b.y, 2);
    g.fill();
  }

  function drawEBullet(g: CanvasRenderingContext2D, b: EBullet): void {
    withGlow(g, '#f0abfc', 10, () => {
      g.fillStyle = '#f5d0fe';
      circle(g, b.x, b.y, 4);
      g.fill();
    });
  }

  function drawPower(g: CanvasRenderingContext2D, p: Power): void {
    if (p.life < 2 && Math.floor(time * 10) % 2 === 0) return; // blink out
    const col = p.kind === 'rapid' ? '#fbbf24' : p.kind === 'triple' ? '#a855f7' : P1;
    const label = p.kind === 'rapid' ? 'R' : p.kind === 'triple' ? '3' : '+';
    const y = p.y + Math.sin(p.bob) * 3;
    withGlow(g, col, 14, () => {
      g.fillStyle = col;
      roundRect(g, p.x - 11, y - 11, 22, 22, 6);
      g.fill();
    });
    g.fillStyle = '#0b1220';
    g.font = `800 15px ${FONT}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(label, p.x, y + 1);
  }

  // ---- HUD --------------------------------------------------------------
  function drawHUD(g: CanvasRenderingContext2D): void {
    g.save();
    g.textAlign = 'center';
    g.textBaseline = 'top';
    withGlow(g, '#5eead4', 12, () => {
      g.fillStyle = '#eafffb';
      g.font = `800 34px ${FONT}`;
      g.fillText(String(score), CX, WALL + 8);
    });
    g.font = `700 14px ${FONT}`;
    g.fillStyle = 'rgba(159,180,255,0.8)';
    g.fillText(`WAVE ${wave}     BEST ${best}`, CX, WALL + 48);

    drawHpBar(g, ships[0], AR_L + 12, WALL + 10, 'left');
    if (ships[1]) drawHpBar(g, ships[1], AR_R - 12, WALL + 10, 'right');
    g.restore();
  }

  function drawHpBar(
    g: CanvasRenderingContext2D,
    s: Ship,
    x: number,
    y: number,
    align: 'left' | 'right',
  ): void {
    const pipW = 18;
    const pipH = 9;
    const gap = 4;
    const totalW = MAX_HP * pipW + (MAX_HP - 1) * gap;
    const startX = align === 'left' ? x : x - totalW;

    g.textAlign = align;
    g.textBaseline = 'top';
    g.font = `800 13px ${FONT}`;
    g.fillStyle = s.alive ? s.color : 'rgba(160,164,175,0.7)';
    g.fillText(s.alive ? `P${s.index + 1}` : `P${s.index + 1} DOWN`, x, y);

    for (let i = 0; i < MAX_HP; i++) {
      roundRect(g, startX + i * (pipW + gap), y + 18, pipW, pipH, 3);
      g.fillStyle = i < s.hp ? s.color : 'rgba(255,255,255,0.1)';
      g.fill();
    }

    const tags: string[] = [];
    if (s.rapid > 0) tags.push('RAPID');
    if (s.triple > 0) tags.push('3X');
    if (tags.length) {
      g.font = `700 10px ${FONT}`;
      g.fillStyle = 'rgba(251,191,36,0.95)';
      g.fillText(tags.join('  '), align === 'left' ? startX : x, y + 32);
    }
  }

  function drawBanner(g: CanvasRenderingContext2D): void {
    if (phase !== 'play' || bannerTimer <= 0) return;
    const a = bannerTimer < 0.4 ? bannerTimer / 0.4 : 1;
    g.save();
    g.globalAlpha = a;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    withGlow(g, '#5eead4', 26, () => {
      g.fillStyle = '#eafffb';
      g.font = `800 66px ${FONT}`;
      g.fillText(`WAVE ${wave}`, CX, CY - 12);
    });
    g.font = `600 20px ${FONT}`;
    g.fillStyle = 'rgba(200,255,245,0.85)';
    g.fillText(`${queue.length} hostiles inbound`, CX, CY + 42);
    g.restore();
  }

  // ---- Overlays & lifecycle --------------------------------------------
  function controlLines(): string[] {
    if (solo) {
      return [
        'Move: WASD or Arrow Keys',
        'Fire: Space or Enter — aim locks to the nearest foe',
        'Kill brutes for power-ups · Esc to pause',
      ];
    }
    return [
      'P1 (green): WASD move · Space fire',
      'P2 (cyan): Arrow Keys move · Enter fire',
      'Shared score · auto-aim · grab power-ups · Esc to pause',
    ];
  }

  function startGame(): void {
    resetState();
    phase = 'play';
    paused = false;
    shell.setPaused(false);
    overlay.hide();
    audio.resume();
  }

  function showStart(): void {
    overlay.panel({
      title: 'Void Gunners',
      subtitle: solo
        ? 'Auto-aim twin-stick survival — how long can you hold out?'
        : 'Two guns, one screen. Survive the swarm together.',
      lines: best > 0 ? [...controlLines(), `Best: ${best}`] : controlLines(),
      buttons: [{ label: 'Start', primary: true, key: 'Enter', onClick: () => startGame() }],
    });
  }

  function showOver(): void {
    overlay.panel({
      title: 'Game Over',
      subtitle: `Score ${score}  ·  Reached Wave ${wave}`,
      lines: best > 0 ? [`Best: ${best}`] : [],
      buttons: [
        { label: 'Play again', primary: true, key: 'Enter', onClick: () => startGame() },
        { label: 'Exit', onClick: () => ctx.exit() },
      ],
    });
  }

  function togglePause(): void {
    paused = !paused;
    shell.setPaused(paused);
    if (paused) {
      overlay.panel({
        title: 'Paused',
        subtitle: `Score ${score}  ·  Wave ${wave}`,
        buttons: [
          {
            label: 'Resume',
            primary: true,
            key: 'Esc',
            onClick: () => {
              overlay.hide();
              paused = false;
              shell.setPaused(false);
            },
          },
          { label: 'Exit', onClick: () => ctx.exit() },
        ],
      });
    } else {
      overlay.hide();
    }
  }

  function onKey(e: KeyboardEvent): void {
    if (e.repeat) return;
    if (e.code === 'Enter' && (phase === 'ready' || phase === 'over')) startGame();
    if (e.code === 'Escape' && phase === 'play') togglePause();
  }
  window.addEventListener('keydown', onKey);

  resetState();
  phase = 'ready';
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
