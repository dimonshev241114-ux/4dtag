import type WebSocket from 'ws';
import { DEFAULT_CLASSES, DEFAULT_LOOK, encodeMsg, type ClassChoice, type Look, type ServerMsg } from '@4dtag/shared';
import { CONFIG } from './config';
import type { Room } from './Room';

/** A player's identity on the server. Outlives individual sockets so a refresh / network blip can resume. */
export class Session {
  ws: WebSocket | null = null;
  room: Room | null = null;
  slot = -1;
  look: Look = { ...DEFAULT_LOOK };
  classes: ClassChoice = { ...DEFAULT_CLASSES };
  /** has presented the secret unlock code (allows locked classes) */
  unlocked = false;
  ready = false;
  graceTimer: NodeJS.Timeout | null = null;
  lastSeen = Date.now();
  invalidCmds = 0;
  private bucket: number = CONFIG.rate.capacity;
  private bucketAt = Date.now();
  private abuse = 0;
  private abuseAt = Date.now();
  private lastRateWarn = 0;

  constructor(readonly id: number, readonly token: string, public name: string) {}

  get connected(): boolean { return this.ws !== null && this.ws.readyState === 1; }

  send(m: ServerMsg): void {
    if (this.connected) this.ws!.send(encodeMsg(m));
  }

  /** Snapshots are loss-tolerant: skip them for a client that is not draining its socket. */
  sendSnapshot(m: ServerMsg): boolean {
    if (!this.connected) return false;
    if (this.ws!.bufferedAmount > CONFIG.maxBufferedBytes) return false;
    this.ws!.send(encodeMsg(m));
    return true;
  }

  /**
   * Token-bucket rate limit. Returns 'ok', 'drop' (over the limit: ignore the message) or 'abuse' (sustained flooding:
   * disconnect). Every dropped message adds to an abuse score that decays over time, so a trickle of refilled tokens
   * cannot hide a flood, and a well-behaved client (which never has a message dropped) never accrues any.
   */
  rateCheck(now = Date.now()): 'ok' | 'drop' | 'abuse' {
    const R = CONFIG.rate;
    this.bucket = Math.min(R.capacity, this.bucket + ((now - this.bucketAt) / 1000) * R.refillPerSec);
    this.bucketAt = now;
    this.abuse = Math.max(0, this.abuse - ((now - this.abuseAt) / 1000) * R.abuseDecayPerSec);
    this.abuseAt = now;
    if (this.bucket >= 1) { this.bucket -= 1; return 'ok'; }
    this.abuse += 1;
    return this.abuse > R.abuseScore ? 'abuse' : 'drop';
  }

  /** True at most once a second, to avoid answering a flood with a flood. */
  shouldWarnRate(now = Date.now()): boolean {
    if (now - this.lastRateWarn < 1000) return false;
    this.lastRateWarn = now;
    return true;
  }
}
