/**
 * Room — a Durable Object that relays messages between the players in one
 * game room. Each room code maps to a single instance (via idFromName), so
 * all peers with the same code share this object.
 *
 * The relay is transport-only: it assigns a stable slot index on join
 * (0 = host), forwards `peer` payloads to the other members, tracks presence,
 * and answers pings. Game logic lives entirely in the browser clients.
 */
export interface Env {
  ROOMS: DurableObjectNamespace;
}

interface Member {
  index: number;
}

const MAX_CAP = 8;

export class Room {
  private sockets = new Map<WebSocket, Member>();
  private used = new Set<number>();
  private max = 2;
  private code = '';

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  constructor(_state: DurableObjectState, _env: Env) {}

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Expected a WebSocket upgrade', { status: 426 });
    }
    const url = new URL(request.url);
    this.code = (url.searchParams.get('code') ?? '').toUpperCase().slice(0, 8);
    this.max = clampInt(url.searchParams.get('max'), 2, MAX_CAP, 2);

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.accept(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  private accept(ws: WebSocket): void {
    ws.accept();

    if (this.sockets.size >= this.max) {
      ws.send(JSON.stringify({ t: 'full' }));
      ws.close(1000, 'room full');
      return;
    }

    const index = this.allocIndex();
    this.sockets.set(ws, { index });

    ws.addEventListener('message', (ev: MessageEvent) => this.onMessage(ws, ev));
    ws.addEventListener('close', () => this.onLeave(ws));
    ws.addEventListener('error', () => this.onLeave(ws));

    ws.send(
      JSON.stringify({
        t: 'welcome',
        index,
        count: this.sockets.size,
        code: this.code,
        max: this.max,
      }),
    );
    this.broadcastPresence();
  }

  private onMessage(ws: WebSocket, ev: MessageEvent): void {
    const member = this.sockets.get(ws);
    if (!member) return;
    let msg: { t?: string; ts?: number; data?: unknown };
    try {
      msg = JSON.parse(typeof ev.data === 'string' ? ev.data : '');
    } catch {
      return;
    }
    if (msg.t === 'ping') {
      ws.send(JSON.stringify({ t: 'pong', ts: msg.ts }));
      return;
    }
    if (msg.t === 'peer') {
      const out = JSON.stringify({ t: 'peer', from: member.index, data: msg.data });
      for (const [sock] of this.sockets) {
        if (sock !== ws) trySend(sock, out);
      }
    }
  }

  private onLeave(ws: WebSocket): void {
    const member = this.sockets.get(ws);
    if (!member) return;
    this.used.delete(member.index);
    this.sockets.delete(ws);
    this.broadcastPresence();
  }

  private broadcastPresence(): void {
    const indices = [...this.sockets.values()].map((m) => m.index).sort((a, b) => a - b);
    const out = JSON.stringify({ t: 'presence', count: this.sockets.size, indices });
    for (const [sock] of this.sockets) trySend(sock, out);
  }

  private allocIndex(): number {
    for (let i = 0; i < this.max; i++) {
      if (!this.used.has(i)) {
        this.used.add(i);
        return i;
      }
    }
    // Should not happen (capacity checked before), but be safe.
    const i = this.sockets.size;
    this.used.add(i);
    return i;
  }
}

function trySend(ws: WebSocket, data: string): void {
  try {
    ws.send(data);
  } catch {
    /* socket may be closing */
  }
}

function clampInt(v: string | null, min: number, max: number, dflt: number): number {
  const n = v ? parseInt(v, 10) : NaN;
  if (Number.isNaN(n)) return dflt;
  return Math.max(min, Math.min(max, n));
}
