import { BTN, MOVE } from './constants';
import { clamp } from './vec';
import { newHook, type InputCmd, type PlayerState } from './movement';
import type { WireCmd } from './protocol';

const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
const r3 = (v: number) => Math.round(v * 1e3) / 1e3;

// ---------------- input commands ----------------
const PI = Math.PI;
export const wrapAngle = (a: number): number => {
  a = (a + PI) % (2 * PI);
  if (a < 0) a += 2 * PI;
  return a - PI;
};

/**
 * Canonical form of a command. BOTH client (before simulating locally) and server (before simulating) pass cmds
 * through this, so prediction and authority simulate bit-identical inputs. Idempotent. Returns null if unusable.
 */
export function sanitizeCmd(c: { seq: number; moveX: number; moveZ: number; yaw: number; pitch: number; buttons: number }): InputCmd | null {
  if (!Number.isInteger(c.seq) || c.seq < 0 || c.seq > 0x7fffffff) return null;
  if (![c.moveX, c.moveZ, c.yaw, c.pitch, c.buttons].every(Number.isFinite)) return null;
  // NB: no normalisation here — stepPlayer normalises diagonals itself, and rounding after normalising could push
  // the length back over 1 and make this function non-idempotent.
  // Yaw is limited to just inside +-PI so that re-wrapping a rounded value can never flip its sign.
  const YAW_LIM = 3.1415;
  return {
    seq: c.seq,
    moveX: r3(clamp(c.moveX, -1, 1)), moveZ: r3(clamp(c.moveZ, -1, 1)),
    yaw: clamp(r4(wrapAngle(c.yaw)), -YAW_LIM, YAW_LIM),
    pitch: r4(clamp(c.pitch, -MOVE.maxPitch, MOVE.maxPitch)),
    buttons: (c.buttons | 0) & (BTN.JUMP | BTN.SPRINT | BTN.CROUCH | BTN.HOOK),
  };
}
export const cmdToWire = (c: InputCmd): WireCmd => [c.seq, c.moveX, c.moveZ, c.yaw, c.pitch, c.buttons];
export function cmdFromWire(w: unknown): InputCmd | null {
  if (!Array.isArray(w) || w.length !== 6) return null;
  const [seq, moveX, moveZ, yaw, pitch, buttons] = w as number[];
  if (typeof seq !== 'number' || typeof moveX !== 'number' || typeof moveZ !== 'number' || typeof yaw !== 'number' || typeof pitch !== 'number' || typeof buttons !== 'number') return null;
  return sanitizeCmd({ seq, moveX, moveZ, yaw, pitch, buttons });
}

// ---------------- full state (owner only; used for reconciliation) ----------------
const FULL_LEN = 38;
export function encodeFull(s: PlayerState): number[] {
  const h = s.hook;
  return [
    r4(s.pos.x), r4(s.pos.y), r4(s.pos.z), r4(s.vel.x), r4(s.vel.y), r4(s.vel.z), s.yaw, s.pitch,
    s.grounded ? 1 : 0, s.halfCyl, s.crouched ? 1 : 0, r4(s.slideTime), r4(s.slideCd), s.airTicks, s.airJumps, s.prevButtons,
    s.wallRunning ? 1 : 0, r4(s.wallNx), r4(s.wallNz), s.wallSide, r4(s.wallTime), r4(s.wallCd),
    h.phase, r4(h.ox), r4(h.oy), r4(h.oz), r4(h.dx), r4(h.dy), r4(h.dz), r4(h.travelled), r4(h.total), h.hit ? 1 : 0, r4(h.rope), r4(h.time),
    r4(s.hookCd), s.speedMul, r4(s.landSpeed), r4(s.yawBias),
  ];
}
export function decodeFull(a: number[], s: PlayerState): boolean {
  if (!Array.isArray(a) || a.length !== FULL_LEN || !a.every(Number.isFinite)) return false;
  s.pos.x = a[0]!; s.pos.y = a[1]!; s.pos.z = a[2]!; s.vel.x = a[3]!; s.vel.y = a[4]!; s.vel.z = a[5]!; s.yaw = a[6]!; s.pitch = a[7]!;
  s.grounded = a[8] === 1; s.halfCyl = a[9]!; s.crouched = a[10] === 1; s.slideTime = a[11]!; s.slideCd = a[12]!; s.airTicks = a[13]!; s.airJumps = a[14]!; s.prevButtons = a[15]!;
  s.wallRunning = a[16] === 1; s.wallNx = a[17]!; s.wallNz = a[18]!; s.wallSide = a[19] as -1 | 0 | 1; s.wallTime = a[20]!; s.wallCd = a[21]!;
  const h = (s.hook = newHook());
  h.phase = a[22] as 0 | 1 | 2; h.ox = a[23]!; h.oy = a[24]!; h.oz = a[25]!; h.dx = a[26]!; h.dy = a[27]!; h.dz = a[28]!;
  h.travelled = a[29]!; h.total = a[30]!; h.hit = a[31] === 1; h.rope = a[32]!; h.time = a[33]!;
  s.hookCd = a[34]!; s.speedMul = a[35]!; s.landSpeed = a[36]!; s.yawBias = a[37]!;
  return true;
}

// ---------------- compact view of other players ----------------
/** flag bits in the compact view */
export const VF = { GROUNDED: 1, CROUCHED: 2, SLIDING: 4, WALLRUN: 8, WALL_RIGHT: 16, HOOK_FLY: 32, HOOK_ATTACHED: 64, INVIS: 128, SLOWED: 256, BOOST: 512 } as const;

export interface RemoteView {
  id: number;
  x: number; y: number; z: number;     // capsule centre
  vx: number; vy: number; vz: number;
  yaw: number; pitch: number;
  halfCyl: number;
  flags: number;
  ev: number;                           // event bits raised since last snapshot
  hook?: { ox: number; oy: number; oz: number; dx: number; dy: number; dz: number; travelled: number; total: number; hit: boolean };
}

export function encodeView(id: number, s: PlayerState, ev: number, extraFlags = 0): number[] {
  let f = extraFlags;
  if (s.grounded) f |= VF.GROUNDED;
  if (s.crouched) f |= VF.CROUCHED;
  if (s.slideTime > 0) f |= VF.SLIDING;
  if (s.wallRunning) { f |= VF.WALLRUN; if (s.wallSide > 0) f |= VF.WALL_RIGHT; }
  if (s.hook.phase === 1) f |= VF.HOOK_FLY; else if (s.hook.phase === 2) f |= VF.HOOK_ATTACHED;
  const a = [id, r3(s.pos.x), r3(s.pos.y), r3(s.pos.z), r3(s.vel.x), r3(s.vel.y), r3(s.vel.z), r3(s.yaw), r3(s.pitch), s.halfCyl, f, ev];
  if (s.hook.phase !== 0) { const h = s.hook; a.push(r3(h.ox), r3(h.oy), r3(h.oz), r3(h.dx), r3(h.dy), r3(h.dz), r3(h.travelled), r3(h.total), h.hit ? 1 : 0); }
  return a;
}
export function decodeView(a: number[]): RemoteView | null {
  if (!Array.isArray(a) || (a.length !== 12 && a.length !== 21) || !a.every(Number.isFinite)) return null;
  const v: RemoteView = { id: a[0]!, x: a[1]!, y: a[2]!, z: a[3]!, vx: a[4]!, vy: a[5]!, vz: a[6]!, yaw: a[7]!, pitch: a[8]!, halfCyl: a[9]!, flags: a[10]!, ev: a[11]! };
  if (a.length === 21) v.hook = { ox: a[12]!, oy: a[13]!, oz: a[14]!, dx: a[15]!, dy: a[16]!, dz: a[17]!, travelled: a[18]!, total: a[19]!, hit: a[20] === 1 };
  return v;
}

/** While a player is frozen (countdown) the sim ignores movement and buttons but still applies look direction. Server and client both use this. */
export function freezeCmd(c: InputCmd): InputCmd {
  return { seq: c.seq, moveX: 0, moveZ: 0, yaw: c.yaw, pitch: c.pitch, buttons: 0 };
}
