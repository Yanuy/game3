/**
 * Wire protocol shared between the browser client and the Cloudflare
 * Durable Object room relay. Kept tiny and JSON-based.
 *
 * Topology: every peer opens a WebSocket to the same room (a Durable Object
 * keyed by the room code). The room assigns a stable slot index on join
 * (0 = host) and relays "peer" payloads between members. Games layer their
 * own messages inside the `data` field.
 */

export const ROOM_CODE_LEN = 4;
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no ambiguous chars

/** Messages the server (room) sends to a client. */
export type ServerMessage =
  | { t: 'welcome'; index: number; count: number; code: string; max: number }
  | { t: 'presence'; count: number; indices: number[] }
  | { t: 'peer'; from: number; data: unknown }
  | { t: 'full' }
  | { t: 'error'; reason: string }
  | { t: 'pong'; ts: number };

/** Messages a client sends to the server (room). */
export type ClientMessage =
  | { t: 'peer'; data: unknown }
  | { t: 'ping'; ts: number };

export function randomRoomCode(len = ROOM_CODE_LEN): string {
  let out = '';
  const a = ROOM_CODE_ALPHABET;
  const rnd = crypto.getRandomValues(new Uint32Array(len));
  for (let i = 0; i < len; i++) out += a[rnd[i] % a.length];
  return out;
}

export function normalizeCode(input: string): string {
  return input
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .replace(/[IO01]/g, (c) => ({ I: 'J', O: 'P', '0': 'P', '1': 'J' })[c] ?? c)
    .slice(0, ROOM_CODE_LEN);
}
