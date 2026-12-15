const num = (v: string | undefined, d: number) => (v !== undefined && Number.isFinite(Number(v)) ? Number(v) : d);

export const CONFIG = {
  port: num(process.env.PORT, 3000),
  host: process.env.HOST ?? '0.0.0.0',
  /** Hard cap on live sessions (connected or in reconnect grace). */
  maxSessions: num(process.env.MAX_SESSIONS, 400),
  /** How long a disconnected player keeps their seat so a refresh / network blip can resume. */
  graceMs: num(process.env.GRACE_MS, 30_000),
  /** A socket must say hello within this long. */
  helloTimeoutMs: num(process.env.HELLO_TIMEOUT_MS, 5_000),
  heartbeatMs: 10_000,
  deadAfterMs: 25_000,
  maxPayload: 4096,
  /** Token bucket per connection (messages). Input messages arrive ~60/s, so allow headroom. */
  rate: { capacity: 240, refillPerSec: 120, abuseScore: 1500, abuseDecayPerSec: 100 },
  /** Max queued input commands per player; oldest are dropped beyond this. */
  maxInputQueue: 8,
  /** Cmds a player may "bank" after stalling and replay as catch-up (anti-speedhack budget). */
  maxCredit: 5,
  maxCatchupPerTick: 2,
  /** Snapshots are skipped for a client whose socket buffer is above this (slow consumer). */
  maxBufferedBytes: 512 * 1024,
  /** Invalid commands tolerated per connection before it is dropped. */
  maxInvalidCmds: 200,
  /** A runner caught this many times is eliminated and spectates. */
  maxCaptures: num(process.env.MAX_CAPTURES, 3),
  /** Pre-round freeze. Tests shorten it. */
  countdownSeconds: num(process.env.COUNTDOWN_S, 8),
  log: process.env.LOG !== '0',
} as const;
