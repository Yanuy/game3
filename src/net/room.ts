/**
 * Client-side room session. Wraps a WebSocket to the room relay and exposes
 * the engine's `NetChannel` so games consume networking without knowing the
 * transport. Includes a ping loop for an RTT estimate.
 */
import type { NetChannel } from '@/engine/types';
import type { ClientMessage, ServerMessage } from './protocol';

/** Where the room relay lives. Overridable at build time. */
const ROOM_URL: string =
  (import.meta.env.VITE_ROOM_URL as string | undefined) ?? deriveDefaultRoomUrl();

function deriveDefaultRoomUrl(): string {
  if (typeof location === 'undefined') return '';
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}/api/room`;
}

export type RoomStatus = 'connecting' | 'connected' | 'closed' | 'error' | 'full';

export interface ConnectOptions {
  code: string;
  max?: number;
  name?: string;
  onStatus?: (s: RoomStatus, detail?: string) => void;
}

export class RoomSession implements NetChannel {
  playerIndex = -1;
  playerCount = 0;
  code = '';
  rttMs = 0;
  private max = 2;

  private ws: WebSocket | null = null;
  private msgHandlers = new Set<(data: unknown, from: number) => void>();
  private presenceHandlers = new Set<(count: number) => void>();
  private pingTimer = 0;
  private closed = false;

  get isHost(): boolean {
    return this.playerIndex === 0;
  }

  static connect(opts: ConnectOptions): Promise<RoomSession> {
    const session = new RoomSession();
    return session.open(opts);
  }

  private open(opts: ConnectOptions): Promise<RoomSession> {
    this.max = opts.max ?? 2;
    this.code = opts.code;
    const url = new URL(ROOM_URL);
    url.searchParams.set('code', opts.code);
    url.searchParams.set('max', String(this.max));
    if (opts.name) url.searchParams.set('name', opts.name);

    return new Promise((resolve, reject) => {
      let settled = false;
      let ws: WebSocket;
      try {
        ws = new WebSocket(url.toString());
      } catch (err) {
        opts.onStatus?.('error', String(err));
        reject(err);
        return;
      }
      this.ws = ws;
      opts.onStatus?.('connecting');

      const failTimer = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          opts.onStatus?.('error', 'timeout');
          try {
            ws.close();
          } catch {
            /* noop */
          }
          reject(new Error('Room connection timed out'));
        }
      }, 8000);

      ws.onmessage = (ev) => {
        let msg: ServerMessage;
        try {
          msg = JSON.parse(ev.data as string) as ServerMessage;
        } catch {
          return;
        }
        switch (msg.t) {
          case 'welcome':
            this.playerIndex = msg.index;
            this.playerCount = msg.count;
            this.code = msg.code;
            this.max = msg.max;
            if (!settled) {
              settled = true;
              clearTimeout(failTimer);
              opts.onStatus?.('connected');
              this.startPing();
              resolve(this);
            }
            for (const h of this.presenceHandlers) h(this.playerCount);
            break;
          case 'presence':
            this.playerCount = msg.count;
            for (const h of this.presenceHandlers) h(this.playerCount);
            break;
          case 'peer':
            for (const h of this.msgHandlers) h(msg.data, msg.from);
            break;
          case 'pong':
            this.rttMs = Math.round(performance.now() - msg.ts);
            break;
          case 'full':
            opts.onStatus?.('full');
            if (!settled) {
              settled = true;
              clearTimeout(failTimer);
              reject(new Error('Room is full'));
            }
            break;
          case 'error':
            opts.onStatus?.('error', msg.reason);
            break;
        }
      };

      ws.onerror = () => {
        opts.onStatus?.('error', 'socket error');
        if (!settled) {
          settled = true;
          clearTimeout(failTimer);
          reject(new Error('Room connection failed'));
        }
      };

      ws.onclose = () => {
        this.stopPing();
        if (!this.closed) opts.onStatus?.('closed');
        this.closed = true;
        for (const h of this.presenceHandlers) h(0);
      };
    });
  }

  private send_(msg: ClientMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  // --- NetChannel implementation -----------------------------------------
  send(data: unknown): void {
    this.send_({ t: 'peer', data });
  }

  onMessage(handler: (data: unknown, from: number) => void): () => void {
    this.msgHandlers.add(handler);
    return () => this.msgHandlers.delete(handler);
  }

  onPresence(handler: (count: number) => void): () => void {
    this.presenceHandlers.add(handler);
    return () => this.presenceHandlers.delete(handler);
  }

  private startPing(): void {
    this.pingTimer = window.setInterval(() => {
      this.send_({ t: 'ping', ts: performance.now() });
    }, 2000);
  }
  private stopPing(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = 0;
  }

  close(): void {
    this.closed = true;
    this.stopPing();
    this.msgHandlers.clear();
    this.presenceHandlers.clear();
    try {
      this.ws?.close();
    } catch {
      /* noop */
    }
    this.ws = null;
  }
}
