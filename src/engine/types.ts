/**
 * Core contracts that every native (built-in) game implements so the portal
 * can mount, run, and tear any of them down uniformly.
 */
import type { AudioBus } from './audio';

/**
 * Runtime play mode passed to a game when it is mounted.
 *  - solo         : single player (usually vs. AI)
 *  - local        : two+ players sharing one device/keyboard
 *  - online-host  : this client authoritatively simulates an online room
 *  - online-guest : this client sends input to the host and renders its state
 */
export type PlayMode = 'solo' | 'local' | 'online-host' | 'online-guest';

/** Minimal realtime transport a game uses for online play. */
export interface NetChannel {
  /** Stable id for the local player (0 = host). */
  readonly playerIndex: number;
  readonly playerCount: number;
  readonly isHost: boolean;
  /** Send a message to peers (host→guests or guest→host). */
  send(data: unknown): void;
  /** Register a handler for inbound peer messages. Returns an unsubscribe. */
  onMessage(handler: (data: unknown, fromIndex: number) => void): () => void;
  /** Fired when a peer joins/leaves; arg is the new player count. */
  onPresence(handler: (playerCount: number) => void): () => void;
  /** Round-trip latency estimate in ms, if known. */
  readonly rttMs: number;
}

export interface GameContext {
  /** Container element to render into. Already sized & positioned by the host. */
  root: HTMLElement;
  audio: AudioBus;
  mode: PlayMode;
  /** Present for online modes. */
  net?: NetChannel | null;
  /** Ask the host to leave the game and return to its page. */
  exit: () => void;
  /** Persist a high score for this game id. */
  reportScore?: (score: number) => void;
  /** Arbitrary per-launch options (difficulty, seed, …). */
  options?: Record<string, unknown>;
}

export interface GameHandle {
  destroy(): void;
  pause?(): void;
  resume?(): void;
}

/** A native game module's default export. */
export type GameFactory = (ctx: GameContext) => GameHandle;
