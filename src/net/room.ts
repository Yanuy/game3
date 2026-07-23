/**
 * Client-side room session.
 *
 * Transport: every peer connects to the room relay (a Cloudflare Durable
 * Object) over WebSocket. For 2-player rooms the session then transparently
 * upgrades to a **WebRTC data channel** — the WebSocket is used only to
 * exchange signaling, after which game traffic flows peer-to-peer. On a LAN
 * this connects directly via host ICE candidates (sub-millisecond latency);
 * over the internet it uses STUN, falling back to the relay if a direct path
 * can't be established.
 *
 * All of this is invisible to games: they see the engine's `NetChannel`.
 */
import type { NetChannel } from '@/engine/types';
import type { ClientMessage, ServerMessage } from './protocol';

const ROOM_URL: string =
  (import.meta.env.VITE_ROOM_URL as string | undefined) ?? deriveDefaultRoomUrl();

const RTC_DISABLED = import.meta.env.VITE_DISABLE_RTC === '1';

const STUN_URLS: string[] = (
  (import.meta.env.VITE_STUN_URLS as string | undefined) ??
  'stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302'
)
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

function deriveDefaultRoomUrl(): string {
  if (typeof location === 'undefined') return '';
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}/api/room`;
}

export type RoomStatus = 'connecting' | 'connected' | 'closed' | 'error' | 'full';
export type Transport = 'relay' | 'p2p';

export interface ConnectOptions {
  code: string;
  max?: number;
  name?: string;
  /** Attempt a WebRTC upgrade for 2-player rooms. Default true. */
  rtc?: boolean;
  onStatus?: (s: RoomStatus, detail?: string) => void;
}

/** Reserved control envelopes multiplexed over the peer channel. */
interface SignalEnvelope {
  __sig: RTCSessionDescriptionInit | { type: 'ice'; candidate: RTCIceCandidateInit };
}
interface PingEnvelope {
  __p: 'ping' | 'pong';
  ts: number;
}

export class RoomSession implements NetChannel {
  playerIndex = -1;
  playerCount = 0;
  code = '';
  rttMs = 0;
  transport: Transport = 'relay';
  private max = 2;

  private ws: WebSocket | null = null;
  private msgHandlers = new Set<(data: unknown, from: number) => void>();
  private presenceHandlers = new Set<(count: number) => void>();
  private transportHandlers = new Set<(t: Transport) => void>();
  private wsPingTimer = 0;
  private dcPingTimer = 0;
  private closed = false;

  // WebRTC
  private rtcEnabled = true;
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private pendingIce: RTCIceCandidateInit[] = [];
  private rtcTried = false;

  get isHost(): boolean {
    return this.playerIndex === 0;
  }

  static connect(opts: ConnectOptions): Promise<RoomSession> {
    return new RoomSession().open(opts);
  }

  private open(opts: ConnectOptions): Promise<RoomSession> {
    this.max = opts.max ?? 2;
    this.code = opts.code;
    this.rtcEnabled = (opts.rtc ?? true) && !RTC_DISABLED && typeof RTCPeerConnection !== 'undefined';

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
              this.startWsPing();
              resolve(this);
            }
            for (const h of this.presenceHandlers) h(this.playerCount);
            this.maybeStartRtc();
            break;
          case 'presence':
            this.playerCount = msg.count;
            for (const h of this.presenceHandlers) h(this.playerCount);
            this.maybeStartRtc();
            break;
          case 'peer':
            this.onRelayPeer(msg.data, msg.from);
            break;
          case 'pong':
            if (this.transport !== 'p2p') this.rttMs = Math.round(performance.now() - msg.ts);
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
        this.stopWsPing();
        if (!this.closed) opts.onStatus?.('closed');
        this.closed = true;
        for (const h of this.presenceHandlers) h(0);
      };
    });
  }

  // --- Relay plumbing -----------------------------------------------------
  private wsSend(msg: ClientMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  /** Control messages always travel over the reliable relay. */
  private sendControl(env: SignalEnvelope): void {
    this.wsSend({ t: 'peer', data: env });
  }

  private onRelayPeer(data: unknown, from: number): void {
    if (isSignal(data)) {
      void this.handleSignal(data.__sig);
      return;
    }
    // Game message arriving over the relay.
    for (const h of this.msgHandlers) h(data, from);
  }

  // --- WebRTC negotiation -------------------------------------------------
  private maybeStartRtc(): void {
    if (
      !this.rtcEnabled ||
      this.rtcTried ||
      this.max > 2 ||
      this.playerCount < 2 ||
      this.playerIndex < 0
    ) {
      return;
    }
    this.rtcTried = true;
    try {
      this.pc = new RTCPeerConnection({ iceServers: STUN_URLS.map((urls) => ({ urls })) });
    } catch {
      this.pc = null;
      return;
    }
    const pc = this.pc;

    pc.onicecandidate = (e) => {
      if (e.candidate) this.sendControl({ __sig: { type: 'ice', candidate: e.candidate.toJSON() } });
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        this.downgradeToRelay();
      }
    };

    if (this.isHost) {
      const dc = pc.createDataChannel('game', { ordered: true });
      this.setupDc(dc);
      void this.makeOffer();
    } else {
      pc.ondatachannel = (e) => this.setupDc(e.channel);
    }
  }

  private async makeOffer(): Promise<void> {
    if (!this.pc) return;
    try {
      const offer = await this.pc.createOffer();
      await this.pc.setLocalDescription(offer);
      this.sendControl({ __sig: offer });
    } catch {
      this.downgradeToRelay();
    }
  }

  private async handleSignal(
    sig: RTCSessionDescriptionInit | { type: 'ice'; candidate: RTCIceCandidateInit },
  ): Promise<void> {
    if (!this.rtcEnabled) return;
    // Late arrival: a guest may receive the offer before presence triggered setup.
    if (!this.pc && sig.type === 'offer') this.maybeStartRtc();
    const pc = this.pc;
    if (!pc) return;

    try {
      if (sig.type === 'offer') {
        await pc.setRemoteDescription(sig as RTCSessionDescriptionInit);
        await this.drainIce();
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        this.sendControl({ __sig: answer });
      } else if (sig.type === 'answer') {
        await pc.setRemoteDescription(sig as RTCSessionDescriptionInit);
        await this.drainIce();
      } else if (sig.type === 'ice') {
        const cand = (sig as { candidate: RTCIceCandidateInit }).candidate;
        if (pc.remoteDescription) await pc.addIceCandidate(cand).catch(() => undefined);
        else this.pendingIce.push(cand);
      }
    } catch {
      this.downgradeToRelay();
    }
  }

  private async drainIce(): Promise<void> {
    if (!this.pc) return;
    const queued = this.pendingIce.splice(0);
    for (const c of queued) await this.pc.addIceCandidate(c).catch(() => undefined);
  }

  private setupDc(dc: RTCDataChannel): void {
    this.dc = dc;
    dc.onopen = () => {
      this.transport = 'p2p';
      this.startDcPing();
      for (const h of this.transportHandlers) h('p2p');
    };
    dc.onclose = () => {
      if (this.transport === 'p2p') this.downgradeToRelay();
    };
    dc.onmessage = (e) => {
      let data: unknown;
      try {
        data = JSON.parse(e.data as string);
      } catch {
        return;
      }
      if (isPing(data)) {
        if (data.__p === 'ping') this.dcRaw({ __p: 'pong', ts: data.ts });
        else this.rttMs = Math.round(performance.now() - data.ts);
        return;
      }
      // Game message over P2P — the only remote peer is the other index.
      const from = this.playerIndex === 0 ? 1 : 0;
      for (const h of this.msgHandlers) h(data, from);
    };
  }

  private dcRaw(obj: PingEnvelope): void {
    if (this.dc && this.dc.readyState === 'open') this.dc.send(JSON.stringify(obj));
  }

  private downgradeToRelay(): void {
    if (this.transport !== 'relay') for (const h of this.transportHandlers) h('relay');
    this.transport = 'relay';
    this.stopDcPing();
    try {
      this.dc?.close();
    } catch {
      /* noop */
    }
    this.dc = null;
  }

  // --- NetChannel ---------------------------------------------------------
  send(data: unknown): void {
    if (this.transport === 'p2p' && this.dc && this.dc.readyState === 'open') {
      this.dc.send(JSON.stringify(data));
    } else {
      this.wsSend({ t: 'peer', data });
    }
  }

  onMessage(handler: (data: unknown, from: number) => void): () => void {
    this.msgHandlers.add(handler);
    return () => this.msgHandlers.delete(handler);
  }

  onPresence(handler: (count: number) => void): () => void {
    this.presenceHandlers.add(handler);
    return () => this.presenceHandlers.delete(handler);
  }

  /** Notified when the active transport changes (relay ⇄ p2p). */
  onTransport(handler: (t: Transport) => void): () => void {
    this.transportHandlers.add(handler);
    return () => this.transportHandlers.delete(handler);
  }

  // --- Ping loops ---------------------------------------------------------
  private startWsPing(): void {
    this.wsPingTimer = window.setInterval(() => this.wsSend({ t: 'ping', ts: performance.now() }), 2000);
  }
  private stopWsPing(): void {
    if (this.wsPingTimer) clearInterval(this.wsPingTimer);
    this.wsPingTimer = 0;
  }
  private startDcPing(): void {
    this.stopDcPing();
    this.dcPingTimer = window.setInterval(() => this.dcRaw({ __p: 'ping', ts: performance.now() }), 1500);
  }
  private stopDcPing(): void {
    if (this.dcPingTimer) clearInterval(this.dcPingTimer);
    this.dcPingTimer = 0;
  }

  close(): void {
    this.closed = true;
    this.stopWsPing();
    this.stopDcPing();
    this.msgHandlers.clear();
    this.presenceHandlers.clear();
    this.transportHandlers.clear();
    try {
      this.dc?.close();
    } catch {
      /* noop */
    }
    try {
      this.pc?.close();
    } catch {
      /* noop */
    }
    try {
      this.ws?.close();
    } catch {
      /* noop */
    }
    this.dc = null;
    this.pc = null;
    this.ws = null;
  }
}

function isSignal(d: unknown): d is SignalEnvelope {
  return typeof d === 'object' && d !== null && '__sig' in d;
}
function isPing(d: unknown): d is PingEnvelope {
  return typeof d === 'object' && d !== null && '__p' in d;
}
