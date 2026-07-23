/**
 * Gravity Duel — an original orbital artillery arena.
 *
 * Two ships circle a central star. Gravity pulls on the ships AND on every
 * bullet, so shots curve into arcs — you win by leading your fire around the
 * gravity well. Solo (vs AI), local 2P, and online host-authoritative rooms.
 */
import type { GameContext, GameHandle, NetChannel } from '@/engine/types';
import { GameShell } from '@/games/common';
import { TAU, clamp, angleDelta, circle, withGlow } from '@/engine';

const W = 960;
const H = 600;
const CX = W / 2;
const CY = H / 2;
const GM = 135000; // gravity strength (G*M)
const STAR_R = 26;
const SHIP_R = 12;
const THRUST = 300;
const TURN = 3.6;
const MAX_SPD = 360;
const DAMP = 0.05;
const BULLET_SPD = 320;
const BULLET_LIFE = 3.4;
const FIRE_CD = 0.34;
const INVULN = 1.5;
const WIN = 7;
const P1 = '#fbbf24';
const P2 = '#22d3ee';

interface Ship {
  x: number;
  y: number;
  vx: number;
  vy: number;
  a: number; // heading
  cd: number; // fire cooldown
  invuln: number;
  thrusting: boolean;
  color: string;
}

interface Bullet {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  owner: number;
}

interface Input {
  turn: number; // -1..1
  thrust: boolean;
  fire: boolean;
}

type Phase = 'ready' | 'play' | 'over' | 'lost-peer';

export default function createGravityDuel(ctx: GameContext): GameHandle {
  const shell = new GameShell(ctx.root, { design: { width: W, height: H }, background: '#04060e' });
  const { keyboard, overlay, particles } = shell;
  const net: NetChannel | null = ctx.net ?? null;
  const isHost = ctx.mode !== 'online-guest';
  const online = ctx.mode === 'online-host' || ctx.mode === 'online-guest';
  const vsAI = ctx.mode === 'solo';

  const ships: Ship[] = [spawnShip(0.6, P1), spawnShip(-0.6, P2)];
  let bullets: Bullet[] = [];
  const scores = [0, 0];
  let phase: Phase = 'ready';
  let shake = 0;
  let snapAccum = 0;
  const guestInput: Input = { turn: 0, thrust: false, fire: false };

  // Static starfield for depth.
  const stars = Array.from({ length: 90 }, () => ({
    x: Math.random() * W,
    y: Math.random() * H,
    r: Math.random() * 1.4 + 0.3,
    tw: Math.random() * TAU,
  }));

  // ---- Networking -------------------------------------------------------
  let offMsg: (() => void) | undefined;
  let offPres: (() => void) | undefined;
  if (net) {
    offMsg = net.onMessage((data) => {
      const m = data as Record<string, unknown>;
      if (isHost && m.t === 'I') {
        guestInput.turn = Number(m.turn) || 0;
        guestInput.thrust = Boolean(m.thrust);
        guestInput.fire = Boolean(m.fire);
      } else if (!isHost && m.t === 'S') {
        applySnapshot(m);
      }
    });
    offPres = net.onPresence((count) => {
      if (count < 2 && phase !== 'over') {
        phase = 'lost-peer';
        overlay.panel({
          title: 'Opponent left',
          subtitle: 'The other pilot disconnected.',
          buttons: [{ label: 'Exit', primary: true, onClick: () => ctx.exit() }],
        });
      }
    });
  }

  function applySnapshot(m: Record<string, unknown>): void {
    const s = m.s as number[][]; // [[x,y,a,thr],...]
    for (let i = 0; i < 2; i++) {
      if (!s[i]) continue;
      // Smooth toward authoritative position.
      ships[i].x += (s[i][0] - ships[i].x) * 0.5;
      ships[i].y += (s[i][1] - ships[i].y) * 0.5;
      ships[i].a = s[i][2];
      ships[i].thrusting = s[i][3] === 1;
    }
    const b = m.b as number[][]; // [[x,y,owner],...]
    bullets = b.map((v) => ({ x: v[0], y: v[1], vx: 0, vy: 0, age: 0, owner: v[2] }));
    scores[0] = (m.sc as number[])[0];
    scores[1] = (m.sc as number[])[1];
    phase = m.ph as Phase;
  }

  function sendSnapshot(): void {
    net?.send({
      t: 'S',
      s: ships.map((s) => [r1(s.x), r1(s.y), r2(s.a), s.thrusting ? 1 : 0]),
      b: bullets.map((b) => [r1(b.x), r1(b.y), b.owner]),
      sc: scores,
      ph: phase,
    });
  }

  // ---- Spawning ---------------------------------------------------------
  function spawnShip(angleFrac: number, color: string): Ship {
    const ang = angleFrac * Math.PI;
    const dist = 220;
    const x = CX + Math.cos(ang) * dist;
    const y = CY + Math.sin(ang) * dist;
    // Tangential velocity for a lazy orbit.
    const tang = ang + Math.PI / 2;
    const orbitSpeed = Math.sqrt(GM / dist) * 0.55;
    return {
      x,
      y,
      vx: Math.cos(tang) * orbitSpeed,
      vy: Math.sin(tang) * orbitSpeed,
      a: ang + Math.PI,
      cd: 0,
      invuln: INVULN,
      thrusting: false,
      color,
    };
  }

  function respawn(i: number): void {
    const s = spawnShip(i === 0 ? Math.random() * 0.5 + 0.3 : -(Math.random() * 0.5 + 0.3), ships[i].color);
    ships[i] = s;
  }

  // ---- Input ------------------------------------------------------------
  function readInput(scheme: 'p1' | 'p2' | 'any'): Input {
    const turnKeys =
      scheme === 'p1'
        ? keyboard.axis(['KeyA'], ['KeyD'])
        : scheme === 'p2'
          ? keyboard.axis(['ArrowLeft'], ['ArrowRight'])
          : keyboard.axis(['KeyA', 'ArrowLeft'], ['KeyD', 'ArrowRight']);
    const thrust =
      scheme === 'p1'
        ? keyboard.isDown('KeyW')
        : scheme === 'p2'
          ? keyboard.isDown('ArrowUp')
          : keyboard.isDown('KeyW', 'ArrowUp');
    const fire =
      scheme === 'p1'
        ? keyboard.isDown('Space')
        : scheme === 'p2'
          ? keyboard.isDown('Enter')
          : keyboard.isDown('Space', 'Enter');
    return { turn: turnKeys, thrust, fire };
  }

  function aiInput(self: Ship, foe: Ship): Input {
    const toStar = Math.hypot(self.x - CX, self.y - CY);
    let desired: number;
    let thrust = false;
    if (toStar < 130) {
      // Escape the star: aim away from it.
      desired = Math.atan2(self.y - CY, self.x - CX);
      thrust = true;
    } else {
      // Aim at the foe with a little lead.
      const lead = 0.35;
      const tx = foe.x + foe.vx * lead;
      const ty = foe.y + foe.vy * lead;
      desired = Math.atan2(ty - self.y, tx - self.x);
      const speed = Math.hypot(self.vx, self.vy);
      thrust = speed < 120 || toStar > 320;
    }
    const da = angleDelta(self.a, desired);
    const turn = clamp(da * 2.2, -1, 1);
    const foeDist = Math.hypot(foe.x - self.x, foe.y - self.y);
    const fire = Math.abs(da) < 0.22 && foeDist < 560;
    return { turn, thrust, fire };
  }

  // ---- Physics ----------------------------------------------------------
  function gravityAt(x: number, y: number): { ax: number; ay: number; r: number } {
    const dx = CX - x;
    const dy = CY - y;
    const r = Math.max(18, Math.hypot(dx, dy));
    const a = GM / (r * r);
    return { ax: (dx / r) * a, ay: (dy / r) * a, r };
  }

  function stepShip(s: Ship, input: Input, dt: number, idx: number): void {
    s.a += input.turn * TURN * dt;
    s.thrusting = input.thrust;
    const g = gravityAt(s.x, s.y);
    s.vx += g.ax * dt;
    s.vy += g.ay * dt;
    if (input.thrust) {
      s.vx += Math.cos(s.a) * THRUST * dt;
      s.vy += Math.sin(s.a) * THRUST * dt;
      if (Math.random() < 0.6) {
        particles.emit(s.x - Math.cos(s.a) * 12, s.y - Math.sin(s.a) * 12, {
          count: 1,
          speed: 60,
          angle: s.a + Math.PI,
          spread: 0.6,
          color: s.color,
          life: 0.3,
          size: 2.5,
        });
      }
    }
    // Damping + speed cap.
    s.vx *= 1 - DAMP * dt;
    s.vy *= 1 - DAMP * dt;
    const sp = Math.hypot(s.vx, s.vy);
    if (sp > MAX_SPD) {
      s.vx = (s.vx / sp) * MAX_SPD;
      s.vy = (s.vy / sp) * MAX_SPD;
    }
    s.x += s.vx * dt;
    s.y += s.vy * dt;

    // Bounce off walls.
    if (s.x < SHIP_R) {
      s.x = SHIP_R;
      s.vx = Math.abs(s.vx) * 0.6;
    } else if (s.x > W - SHIP_R) {
      s.x = W - SHIP_R;
      s.vx = -Math.abs(s.vx) * 0.6;
    }
    if (s.y < SHIP_R) {
      s.y = SHIP_R;
      s.vy = Math.abs(s.vy) * 0.6;
    } else if (s.y > H - SHIP_R) {
      s.y = H - SHIP_R;
      s.vy = -Math.abs(s.vy) * 0.6;
    }

    // Star collision → destroyed.
    if (g.r < STAR_R + SHIP_R && s.invuln <= 0) {
      destroyShip(idx, -1);
      return;
    }

    if (s.invuln > 0) s.invuln -= dt;
    if (s.cd > 0) s.cd -= dt;
    if (input.fire && s.cd <= 0) {
      fire(s, idx);
      s.cd = FIRE_CD;
    }
  }

  function fire(s: Ship, owner: number): void {
    bullets.push({
      x: s.x + Math.cos(s.a) * (SHIP_R + 4),
      y: s.y + Math.sin(s.a) * (SHIP_R + 4),
      vx: s.vx + Math.cos(s.a) * BULLET_SPD,
      vy: s.vy + Math.sin(s.a) * BULLET_SPD,
      age: 0,
      owner,
    });
    shell.audio.shoot();
  }

  function destroyShip(idx: number, scorer: number): void {
    shell.audio.explosion();
    shake = Math.min(22, shake + 16);
    particles.emit(ships[idx].x, ships[idx].y, {
      count: 34,
      speed: 260,
      color: [ships[idx].color, '#ffffff'],
      life: 0.8,
      size: 3.5,
    });
    if (scorer >= 0) {
      scores[scorer]++;
      if (scores[scorer] >= WIN) {
        phase = 'over';
        shell.audio.win();
        showOver();
        return;
      }
    }
    respawn(idx);
  }

  function stepBullets(dt: number): void {
    const next: Bullet[] = [];
    for (const b of bullets) {
      const g = gravityAt(b.x, b.y);
      b.vx += g.ax * dt;
      b.vy += g.ay * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.age += dt;

      if (b.age > BULLET_LIFE) continue;
      if (b.x < 0 || b.x > W || b.y < 0 || b.y > H) continue;
      if (g.r < STAR_R) {
        particles.emit(b.x, b.y, { count: 4, speed: 80, color: '#ffd27a', life: 0.3 });
        continue;
      }
      // Hit opponent?
      let consumed = false;
      for (let i = 0; i < 2; i++) {
        if (i === b.owner) continue;
        const s = ships[i];
        if (s.invuln > 0) continue;
        if (Math.hypot(s.x - b.x, s.y - b.y) < SHIP_R + 3) {
          destroyShip(i, b.owner);
          consumed = true;
          break;
        }
      }
      if (!consumed) next.push(b);
    }
    bullets = next;
  }

  // ---- Update -----------------------------------------------------------
  function update(dt: number): void {
    if (shake > 0) shake = Math.max(0, shake - dt * 60);
    if (phase !== 'play') return;
    // Pause (Escape) is handled by the window key listener to avoid
    // double-toggling on a single keypress.

    if (online && !isHost) {
      // Guest: gather + send input, render from snapshots.
      const inp = readInput('any');
      net?.send({ t: 'I', turn: inp.turn, thrust: inp.thrust, fire: inp.fire });
      // Local extrapolation for smoothness handled in applySnapshot smoothing.
      return;
    }

    const in0 = online ? readInput('any') : readInput(vsAI ? 'any' : 'p1');
    const in1 = vsAI ? aiInput(ships[1], ships[0]) : online ? guestInput : readInput('p2');
    stepShip(ships[0], in0, dt, 0);
    stepShip(ships[1], in1, dt, 1);
    stepBullets(dt);

    if (online) {
      snapAccum += dt;
      if (snapAccum >= 1 / 30) {
        snapAccum = 0;
        sendSnapshot();
      }
    }
  }

  // ---- Render -----------------------------------------------------------
  let time = 0;
  function render(): void {
    time += 0.016;
    const g = shell.ctx;
    g.save();
    if (shake > 0) g.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);

    // Starfield
    for (const s of stars) {
      g.globalAlpha = 0.3 + 0.5 * (0.5 + 0.5 * Math.sin(time * 2 + s.tw));
      g.fillStyle = '#9fb4ff';
      g.fillRect(s.x, s.y, s.r, s.r);
    }
    g.globalAlpha = 1;

    // Gravity guide rings
    g.strokeStyle = 'rgba(255,255,255,0.04)';
    g.lineWidth = 1;
    for (let rr = 80; rr < 320; rr += 60) {
      g.beginPath();
      g.arc(CX, CY, rr, 0, TAU);
      g.stroke();
    }

    // Star
    const pulse = 1 + Math.sin(time * 3) * 0.06;
    const grd = g.createRadialGradient(CX, CY, 2, CX, CY, STAR_R * 3.4);
    grd.addColorStop(0, '#fff7e0');
    grd.addColorStop(0.35, '#ffd27a');
    grd.addColorStop(0.7, 'rgba(255,140,60,0.35)');
    grd.addColorStop(1, 'rgba(255,140,60,0)');
    g.fillStyle = grd;
    circle(g, CX, CY, STAR_R * 3.4 * pulse);
    g.fill();
    withGlow(g, '#ffcf6b', 30, () => {
      g.fillStyle = '#fff2cf';
      circle(g, CX, CY, STAR_R * pulse);
      g.fill();
    });

    // Bullets
    for (const b of bullets) {
      const col = b.owner === 0 ? P1 : P2;
      withGlow(g, col, 12, () => {
        g.fillStyle = col;
        circle(g, b.x, b.y, 3.2);
        g.fill();
      });
    }

    // Ships
    for (const s of ships) drawShip(g, s);

    // HUD scores
    g.font = '800 40px "Space Grotesk", system-ui, sans-serif';
    g.textBaseline = 'top';
    g.textAlign = 'left';
    g.fillStyle = P1;
    g.globalAlpha = 0.9;
    g.fillText(String(scores[0]), 28, 20);
    g.textAlign = 'right';
    g.fillStyle = P2;
    g.fillText(String(scores[1]), W - 28, 20);
    g.globalAlpha = 1;

    g.restore();
  }

  function drawShip(g: CanvasRenderingContext2D, s: Ship): void {
    g.save();
    g.translate(s.x, s.y);
    g.rotate(s.a);
    if (s.invuln > 0 && Math.floor(time * 12) % 2 === 0) g.globalAlpha = 0.4;
    // Thrust flame
    if (s.thrusting) {
      g.fillStyle = '#ffd27a';
      g.beginPath();
      g.moveTo(-SHIP_R, 0);
      g.lineTo(-SHIP_R - 10 - Math.random() * 6, -3);
      g.lineTo(-SHIP_R - 10 - Math.random() * 6, 3);
      g.closePath();
      g.fill();
    }
    withGlow(g, s.color, 14, () => {
      g.fillStyle = s.color;
      g.beginPath();
      g.moveTo(SHIP_R + 2, 0);
      g.lineTo(-SHIP_R, -SHIP_R * 0.8);
      g.lineTo(-SHIP_R * 0.5, 0);
      g.lineTo(-SHIP_R, SHIP_R * 0.8);
      g.closePath();
      g.fill();
    });
    g.restore();
  }

  // ---- Overlays & lifecycle --------------------------------------------
  function controlLines(): string[] {
    if (vsAI) return ['You: A/D turn · W thrust · Space fire', 'Gravity curves your shots — lead the target.'];
    if (online) return ['Turn: A/D or ←/→', 'Thrust: W or ↑ · Fire: Space or Enter'];
    return ['P1 (amber): A/D · W · Space', 'P2 (cyan): ←/→ · ↑ · Enter'];
  }

  function showStart(): void {
    overlay.panel({
      title: 'Gravity Duel',
      subtitle: 'Orbit the star. Bend your shots. First to 7 hits.',
      lines: controlLines(),
      buttons: [
        {
          label: 'Launch',
          primary: true,
          key: 'Enter',
          onClick: () => {
            overlay.hide();
            shell.audio.resume();
            phase = 'play';
          },
        },
      ],
    });
  }

  function showOver(): void {
    const win0 = scores[0] > scores[1];
    let title: string;
    if (vsAI) title = win0 ? 'Victory! 🎉' : 'Destroyed';
    else if (online) title = win0 === isHost ? 'Victory! 🎉' : 'Destroyed';
    else title = win0 ? 'Amber wins! 🎉' : 'Cyan wins! 🎉';
    overlay.panel({
      title,
      subtitle: `${scores[0]} — ${scores[1]}`,
      buttons: [
        ...(isHost
          ? [
              {
                label: 'Rematch',
                primary: true,
                key: 'Enter',
                onClick: () => {
                  scores[0] = 0;
                  scores[1] = 0;
                  bullets = [];
                  respawn(0);
                  respawn(1);
                  overlay.hide();
                  phase = 'play';
                },
              },
            ]
          : []),
        { label: 'Exit', onClick: () => ctx.exit() },
      ],
    });
  }

  let paused = false;
  function togglePause(): void {
    paused = !paused;
    shell.setPaused(paused);
    if (paused) {
      overlay.panel({
        title: 'Paused',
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
    } else overlay.hide();
  }

  function onKey(e: KeyboardEvent): void {
    if ((e.code === 'Enter' || e.code === 'Space') && phase === 'ready') {
      overlay.hide();
      shell.audio.resume();
      phase = 'play';
    }
    if (e.code === 'Escape' && !online && phase === 'play') togglePause();
  }
  window.addEventListener('keydown', onKey);

  shell.onUpdate(update);
  shell.onRender(render);
  shell.start();

  if (!online || isHost) showStart();
  else {
    overlay.panel({ title: 'Connected', subtitle: 'Waiting for host…', dim: true });
    const off = net!.onMessage((d) => {
      if ((d as { t?: string }).t === 'S') {
        overlay.hide();
        phase = 'play';
        off();
      }
    });
  }

  return {
    destroy() {
      window.removeEventListener('keydown', onKey);
      offMsg?.();
      offPres?.();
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

function r1(n: number): number {
  return Math.round(n);
}
function r2(n: number): number {
  return Math.round(n * 100) / 100;
}
