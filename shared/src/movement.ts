import { BTN, DT, EV, MOVE, MOVE2, PLAYER, ZONE } from './constants';
import { clamp, type Vec3 } from './vec';
import { QUERY_GROUPS, type PhysicsWorld, type PlayerBody } from './physics';

/** One tick of player intent. Clients send these; the server simulates them. */
export interface InputCmd {
  seq: number;
  /** -1..1 strafe (right positive) and forward (forward positive) */
  moveX: number;
  moveZ: number;
  yaw: number;
  pitch: number;
  buttons: number;
}

export interface HookState {
  /** 0 idle, 1 flying, 2 attached */
  phase: 0 | 1 | 2;
  ox: number; oy: number; oz: number;   // fire origin
  dx: number; dy: number; dz: number;   // unit direction
  travelled: number;
  total: number;                         // distance to impact (or max range on a miss)
  hit: boolean;
  rope: number;                          // current max rope length (only shortens)
  time: number;
}

export interface PlayerState {
  pos: Vec3;      // capsule centre
  vel: Vec3;
  yaw: number;
  pitch: number;
  grounded: boolean;
  halfCyl: number;
  crouched: boolean;
  slideTime: number;
  slideCd: number;
  /** consecutive ticks without ground contact (coyote window absorbs 1-tick contact flicker) */
  airTicks: number;
  airJumps: number;
  prevButtons: number;
  /** wall run */
  wallRunning: boolean;
  wallNx: number; wallNz: number;
  wallSide: -1 | 0 | 1;      // -1 wall on left, +1 on right
  wallTime: number;
  wallCd: number;
  hook: HookState;
  hookCd: number;
  /** multiplier on top speeds; gadgets (Phase 5) drive this from the server */
  speedMul: number;
  /** EV bits raised during the most recent tick */
  events: number;
  /** fall speed at last landing, for audio/camera */
  landSpeed: number;
  /** accumulated rotation from portals: effective yaw = command yaw + yawBias */
  yawBias: number;
}

const STAND_HALF = PLAYER.halfCyl;
const COYOTE_TICKS = 3;

export function newHook(): HookState {
  return { phase: 0, ox: 0, oy: 0, oz: 0, dx: 0, dy: 0, dz: -1, travelled: 0, total: 0, hit: false, rope: 0, time: 0 };
}

export function newPlayerState(feetPos: Vec3): PlayerState {
  return {
    pos: { x: feetPos.x, y: feetPos.y + STAND_HALF + PLAYER.radius, z: feetPos.z },
    vel: { x: 0, y: 0, z: 0 },
    yaw: 0, pitch: 0, grounded: false,
    halfCyl: STAND_HALF, crouched: false, slideTime: 0, slideCd: 0, airTicks: 0, airJumps: MOVE2.airJumps, prevButtons: 0,
    wallRunning: false, wallNx: 0, wallNz: 0, wallSide: 0, wallTime: 0, wallCd: 0,
    hook: newHook(), hookCd: 0, speedMul: 1, events: 0, landSpeed: 0, yawBias: 0,
  };
}

/** Eye height above the capsule centre for the current stance. */
export function eyeOffset(s: PlayerState): number {
  return s.halfCyl + PLAYER.radius - MOVE2.eyeBelowTop;
}
export function feetY(s: PlayerState): number {
  return s.pos.y - s.halfCyl - PLAYER.radius;
}
export function isSliding(s: PlayerState): boolean {
  return s.slideTime > 0;
}

/** Re-place the player (spawn, portal, respawn): resets transient movement state. */
export function teleportPlayer(s: PlayerState, pb: PlayerBody, phys: PhysicsWorld, feetPos: Vec3): void {
  setStance(s, pb, phys, false, true);
  s.pos = { x: feetPos.x, y: feetPos.y + s.halfCyl + PLAYER.radius, z: feetPos.z };
  s.vel = { x: 0, y: 0, z: 0 };
  s.slideTime = 0; s.slideCd = 0; s.wallRunning = false; s.wallCd = 0; s.hook = newHook(); s.hookCd = 0; s.airJumps = MOVE2.airJumps;
  s.grounded = false; s.airTicks = 99; s.prevButtons = 0;
  pb.body.setTranslation(s.pos, true);
}

/** Change capsule height keeping the feet planted. */
function setStance(s: PlayerState, pb: PlayerBody, phys: PhysicsWorld, crouch: boolean, force = false): void {
  const target = crouch ? MOVE2.crouchHalfCyl : STAND_HALF;
  if (!force && s.halfCyl === target) return;
  s.pos.y += target - s.halfCyl;
  s.halfCyl = target;
  s.crouched = crouch;
  pb.collider.setHalfHeight(target);
  pb.body.setTranslation(s.pos, true);
  phys.sync(); // refresh the query pipeline so the controller sees the new shape this tick
}

/** Is there room above to stand up? Casts a small cross of rays from the capsule's cylinder top. */
function canStand(s: PlayerState, pb: PlayerBody, phys: PhysicsWorld): boolean {
  if (s.halfCyl >= STAND_HALF) return true;
  const len = STAND_HALF - s.halfCyl + PLAYER.radius + 0.03;
  const oy = s.pos.y + s.halfCyl;
  const r = PLAYER.radius * 0.8;
  for (const [ox, oz] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]] as const) {
    if (phys.raycast(pb, s.pos.x + ox, oy, s.pos.z + oz, 0, 1, 0, len)) return false;
  }
  return true;
}

const GROUND_SKIN = 0.02;      // resting gap between capsule bottom and floor (matches controller offset)
const GROUND_TOLERANCE = 0.05; // gap at or below which we count as standing
const SNAP_DOWN = 0.25;        // how far we pull the player down to stay glued to slopes / steps going down

/**
 * Distance from the bottom of the capsule to the ground below (null if none within maxGap).
 * Uses a small cross of rays so ledge edges and slopes behave. We do this ourselves because Rapier's
 * computedGrounded flickers on flat floors while moving (periodic +skin-height corrections).
 */
function probeGround(s: PlayerState, pb: PlayerBody, phys: PhysicsWorld, maxGap: number): number | null {
  const r = PLAYER.radius, cy = s.pos.y - s.halfCyl; // centre of the bottom hemisphere
  const d = r * 0.7;
  let best: number | null = null;
  for (const [ox, oz] of [[0, 0], [d, 0], [-d, 0], [0, d], [0, -d]] as const) {
    const h = phys.raycast(pb, s.pos.x + ox, cy, s.pos.z + oz, 0, -1, 0, maxGap + r + 0.05);
    if (!h || h.ny < 0.5) continue;
    const off = Math.hypot(ox, oz);
    const gap = h.toi - Math.sqrt(Math.max(0, r * r - off * off)); // hemisphere underside is higher off-centre
    if (best === null || gap < best) best = gap;
  }
  return best !== null && best <= maxGap ? best : null;
}

function hookRelease(s: PlayerState, cooldown: number): void {
  if (s.hook.phase === 0) return;
  s.hook.phase = 0;
  s.hookCd = cooldown;
  s.events |= EV.HOOK_RELEASE;
}

function wallRunEnd(s: PlayerState, cooldown: number = MOVE2.wall.cooldown): void {
  if (!s.wallRunning) return;
  s.wallRunning = false; s.wallSide = 0; s.wallCd = cooldown;
  s.events |= EV.WALLRUN_END;
}

/** Look for a wall-runnable surface beside/ahead of the player. Returns unit horizontal normal or null. */
function probeWall(s: PlayerState, pb: PlayerBody, phys: PhysicsWorld): { nx: number; nz: number; side: -1 | 1 } | null {
  const W = MOVE2.wall;
  const reach = PLAYER.radius + W.probe;
  const c = Math.cos(s.yaw), sn = Math.sin(s.yaw);
  // camera-relative directions on the horizontal plane (yaw 0 faces -Z, right is +X)
  const right = { x: c, z: -sn }, fwd = { x: -sn, z: -c };
  const k = Math.SQRT1_2;
  const dirs: [number, number, -1 | 1][] = [
    [right.x, right.z, 1], [-right.x, -right.z, -1],
    [(right.x + fwd.x) * k, (right.z + fwd.z) * k, 1], [(-right.x + fwd.x) * k, (-right.z + fwd.z) * k, -1],
  ];
  let best: { nx: number; nz: number; side: -1 | 1; toi: number } | null = null;
  for (const [dx, dz, side] of dirs) {
    const h = phys.raycast(pb, s.pos.x, s.pos.y, s.pos.z, dx, 0, dz, reach);
    if (!h || !h.flags.wallRun || Math.abs(h.ny) > W.maxNormalY) continue;
    const hl = Math.hypot(h.nx, h.nz);
    if (hl < 0.5) continue;
    if (!best || h.toi < best.toi) best = { nx: h.nx / hl, nz: h.nz / hl, side, toi: h.toi };
  }
  return best;
}

function wrapYaw(a: number): number {
  return a > Math.PI ? a - 2 * Math.PI : a < -Math.PI ? a + 2 * Math.PI : a;
}
/** Rotate a horizontal vector the way a yaw change of `th` rotates facing directions ((-sin y, -cos y)). */
function rotXZ(x: number, z: number, th: number): { x: number; z: number } {
  const c = Math.cos(th), sn = Math.sin(th);
  return { x: x * c + z * sn, z: z * c - x * sn };
}

/**
 * Portal transit. If the move prev -> np crossed the plane of an active portal (front to back, through its opening), return the
 * transformed position and update velocity/yaw; otherwise null.
 */
function portalTransit(s: PlayerState, phys: PhysicsWorld, prev: Vec3, np: Vec3): Vec3 | null {
  for (const P of phys.activePortals) {
    const nx = -Math.sin(P.yaw), nz = -Math.cos(P.yaw);
    const sb = (prev.x - P.pos.x) * nx + (prev.z - P.pos.z) * nz;
    const sa = (np.x - P.pos.x) * nx + (np.z - P.pos.z) * nz;
    if (!(sb > 0 && sa <= 0)) continue;
    const t = sb / (sb - sa);
    const qx = prev.x + (np.x - prev.x) * t, qy = prev.y + (np.y - prev.y) * t, qz = prev.z + (np.z - prev.z) * t;
    const lat = (qx - P.pos.x) * -nz + (qz - P.pos.z) * nx;
    if (Math.abs(lat) > P.w / 2 - 0.05 || Math.abs(qy - P.pos.y) > P.h / 2 - 0.05) continue;
    const X = phys.portalById(P.link);
    if (!X) continue;
    const th = X.yaw - P.yaw + Math.PI;
    const r = rotXZ(np.x - P.pos.x, np.z - P.pos.z, th);
    const out = { x: X.pos.x + r.x, y: X.pos.y + (np.y - P.pos.y), z: X.pos.z + r.z };
    const v = rotXZ(s.vel.x, s.vel.z, th);
    s.vel.x = v.x; s.vel.z = v.z;
    s.yawBias = wrapYaw(s.yawBias + th);
    s.yaw = wrapYaw(s.yaw + th);
    wallRunEnd(s);
    if (s.hook.phase !== 0) hookRelease(s, MOVE2.hook.cooldown);
    s.events |= EV.PORTAL;
    return out;
  }
  return null;
}

/**
 * After the world switched dimension, push a player out of any newly solid box they are standing inside (shortest way out).
 * Deterministic and pure geometry, so server and client agree. Returns true if the player was moved.
 */
export function resolveDimensionOverlap(s: PlayerState, pb: PlayerBody, phys: PhysicsWorld): boolean {
  let moved = false;
  for (let pass = 0; pass < 4; pass++) {
    let any = false;
    for (const { box } of phys.dimBoxes) {
      if (box.dim !== phys.dimension) continue;
      const hx = box.size.x / 2 + PLAYER.radius, hz = box.size.z / 2 + PLAYER.radius, hy = box.size.y / 2 + s.halfCyl + PLAYER.radius;
      const dx = s.pos.x - box.pos.x, dy = s.pos.y - box.pos.y, dz = s.pos.z - box.pos.z;
      if (Math.abs(dx) >= hx || Math.abs(dy) >= hy || Math.abs(dz) >= hz) continue;
      // candidate exits: +x -x +z -z (sideways) and up; never down
      const opts: [number, 'x' | 'z' | 'y', number][] = [
        [hx - dx, 'x', hx + 0.03], [hx + dx, 'x', -hx - 0.03], [hz - dz, 'z', hz + 0.03], [hz + dz, 'z', -hz - 0.03], [(hy - dy) * 1.5, 'y', hy + 0.03],
      ];
      opts.sort((a, b) => a[0] - b[0]);
      const [, axis, off] = opts[0]!;
      if (axis === 'x') { s.pos.x = box.pos.x + off; if (Math.sign(s.vel.x) !== Math.sign(off)) s.vel.x = 0; }
      else if (axis === 'z') { s.pos.z = box.pos.z + off; if (Math.sign(s.vel.z) !== Math.sign(off)) s.vel.z = 0; }
      else { s.pos.y = box.pos.y + off; if (s.vel.y < 0) s.vel.y = 0; }
      any = moved = true;
    }
    if (!any) break;
  }
  if (moved) {
    const B = phys.bounds;
    s.pos.x = Math.min(B.max.x, Math.max(B.min.x, s.pos.x)); s.pos.z = Math.min(B.max.z, Math.max(B.min.z, s.pos.z)); s.pos.y = Math.min(B.max.y, s.pos.y);
    pb.body.setTranslation(s.pos, true);
    phys.sync();
    s.grounded = false; s.airTicks = 99;
  }
  return moved;
}

/** Advance one fixed tick. Deterministic w.r.t. state + cmd + world so server and client agree. */
export function stepPlayer(s: PlayerState, cmd: InputCmd, pb: PlayerBody, phys: PhysicsWorld): void {
  s.events = 0;
  s.yaw = wrapYaw(cmd.yaw + s.yawBias);
  s.pitch = clamp(cmd.pitch, -MOVE.maxPitch, MOVE.maxPitch);
  const v = s.vel;

  const btn = cmd.buttons, prev = s.prevButtons;
  const jumpHeld = (btn & BTN.JUMP) !== 0;
  const jumpPressed = jumpHeld && (prev & BTN.JUMP) === 0;
  const crouchHeld = (btn & BTN.CROUCH) !== 0;
  const crouchPressed = crouchHeld && (prev & BTN.CROUCH) === 0;
  const hookHeld = (btn & BTN.HOOK) !== 0;
  const hookPressed = hookHeld && (prev & BTN.HOOK) === 0;
  s.prevButtons = btn;

  if (s.slideCd > 0) s.slideCd -= DT;
  if (s.wallCd > 0) s.wallCd -= DT;
  if (s.hookCd > 0) s.hookCd -= DT;

  let mx = clamp(cmd.moveX, -1, 1), mz = clamp(cmd.moveZ, -1, 1);
  const len = Math.hypot(mx, mz);
  if (len > 1) { mx /= len; mz /= len; }
  const sin = Math.sin(s.yaw), cos = Math.cos(s.yaw);
  const wishX = -sin * mz + cos * mx;
  const wishZ = -cos * mz - sin * mx;
  const inputMag = Math.min(1, len);
  let jumpConsumed = false;

  // ---------- grappling hook ----------
  const H = MOVE2.hook;
  if (hookPressed && s.hook.phase === 0 && s.hookCd <= 0) {
    const cp = Math.cos(s.pitch);
    const dx = -sin * cp, dy = Math.sin(s.pitch), dz = -cos * cp;
    const ox = s.pos.x, oy = s.pos.y + eyeOffset(s), oz = s.pos.z;
    const h = phys.raycast(pb, ox, oy, oz, dx, dy, dz, H.range);
    s.hook = { phase: 1, ox, oy, oz, dx, dy, dz, travelled: 0, total: h ? h.toi : H.range, hit: !!h && h.flags.grapple, rope: 0, time: 0 };
    s.events |= EV.HOOK_FIRE;
  }
  if (s.hook.phase !== 0) {
    const hk = s.hook;
    hk.time += DT;
    if (!hookHeld) hookRelease(s, hk.phase === 2 ? H.cooldown : H.missCooldown);
    else if (hk.phase === 1) {
      hk.travelled += H.flySpeed * DT;
      if (hk.travelled >= hk.total) {
        hk.travelled = hk.total;
        if (hk.hit) {
          hk.phase = 2;
          hk.rope = Math.hypot(hk.ox + hk.dx * hk.total - s.pos.x, hk.oy + hk.dy * hk.total - s.pos.y, hk.oz + hk.dz * hk.total - s.pos.z);
          s.events |= EV.HOOK_ATTACH;
          if (s.grounded) { v.y = Math.max(v.y, H.attachPop); s.airTicks = 99; }
          if (s.wallRunning) wallRunEnd(s);
        } else {
          hookRelease(s, H.missCooldown);
          s.events |= EV.HOOK_MISS;
        }
      }
    } else if (jumpPressed) {
      v.y += H.releaseHop; jumpConsumed = true;
      hookRelease(s, H.cooldown);
    } else if (hk.time > H.maxTime) hookRelease(s, H.cooldown);
  }

  // ---------- stance: crouch / slide ----------
  const speedH = Math.hypot(v.x, v.z);
  if (s.hook.phase !== 2) {
    if (crouchPressed && s.grounded && !s.crouched && s.slideCd <= 0 && speedH >= MOVE2.slide.minSpeed && mz > 0) {
      s.slideTime = MOVE2.slide.duration;
      const boost = Math.min(MOVE2.slide.boost * speedH, Math.max(speedH, MOVE2.slide.maxSpeed)) / speedH;
      v.x *= boost; v.z *= boost;
      s.events |= EV.SLIDE_START;
    }
  }
  const slideWanted = s.slideTime > 0 && crouchHeld && s.airTicks <= COYOTE_TICKS && Math.hypot(v.x, v.z) > MOVE2.slide.endSpeed;
  if (!slideWanted && s.slideTime > 0) { s.slideTime = 0; s.slideCd = MOVE2.slide.cooldown; }
  if (crouchHeld && !s.wallRunning) setStance(s, pb, phys, true);
  else if (!crouchHeld || s.wallRunning) { if (s.halfCyl < STAND_HALF && canStand(s, pb, phys)) setStance(s, pb, phys, false); }
  const sliding = s.slideTime > 0;
  if (sliding) s.slideTime -= DT;

  // ---------- wall run ----------
  const W = MOVE2.wall;
  let wallTangent: { x: number; z: number } | null = null;
  if (s.wallRunning) {
    const h = phys.raycast(pb, s.pos.x, s.pos.y, s.pos.z, -s.wallNx, 0, -s.wallNz, PLAYER.radius + W.probe + 0.15);
    s.wallTime += DT;
    if (s.grounded || !h || !h.flags.wallRun || Math.abs(h.ny) > W.maxNormalY || mz <= 0.1 || s.wallTime > W.maxTime || crouchHeld || s.hook.phase === 2 || Math.hypot(v.x, v.z) < W.minSpeed * 0.7) {
      // running out of time forces a long cooldown so wall runs cannot be chained forever
      wallRunEnd(s, s.wallTime > W.maxTime ? W.timeoutCooldown : W.cooldown);
    } else {
      const hl = Math.hypot(h.nx, h.nz);
      s.wallNx = h.nx / hl; s.wallNz = h.nz / hl;
    }
  } else if (!s.grounded && s.wallCd <= 0 && mz > 0.1 && s.hook.phase !== 2 && !s.crouched && Math.hypot(v.x, v.z) >= W.minSpeed && v.y > -W.maxFall * 2.5) {
    const hit = probeWall(s, pb, phys);
    if (hit) {
      s.wallRunning = true; s.wallTime = 0;
      s.wallNx = hit.nx; s.wallNz = hit.nz; s.wallSide = hit.side;
      s.airJumps = MOVE2.airJumps;
      v.y = Math.min(v.y, 1.5);
      s.events |= EV.WALLRUN_START;
    }
  }
  if (s.wallRunning) {
    // tangent along the wall, oriented the way the player is looking
    let tx = -s.wallNz, tz = s.wallNx;
    if (tx * -sin + tz * -cos < 0) { tx = -tx; tz = -tz; }
    wallTangent = { x: tx, z: tz };
    // side of the wall relative to the player's right vector
    s.wallSide = (-s.wallNx * cos + -s.wallNz * -sin) > 0 ? 1 : -1;
  }

  // ---------- jumping ----------
  if (!jumpConsumed && jumpHeld) {
    if (s.wallRunning && jumpPressed) {
      const hx = v.x * 0.45, hz = v.z * 0.45;
      v.x = hx + s.wallNx * W.jumpOut; v.z = hz + s.wallNz * W.jumpOut; v.y = W.jumpUp;
      wallRunEnd(s); s.wallCd = W.cooldown;
      s.airJumps = MOVE2.airJumps;
      s.events |= EV.WALL_JUMP;
      s.grounded = false;
    } else if ((s.grounded || s.airTicks <= COYOTE_TICKS) && !s.wallRunning) {
      if (s.halfCyl >= STAND_HALF || canStand(s, pb, phys)) {
        if (s.halfCyl < STAND_HALF) setStance(s, pb, phys, false);
        v.y = MOVE.jumpSpeed; s.grounded = false; s.airTicks = 99; s.slideTime = 0;
        s.events |= EV.JUMP;
      }
    } else if (jumpPressed && !s.grounded && s.airTicks > COYOTE_TICKS && s.airJumps > 0 && s.hook.phase !== 2) {
      s.airJumps--;
      v.y = Math.max(v.y, 0) + MOVE2.airJumpSpeed;
      s.events |= EV.AIR_JUMP;
    }
  }

  // ---------- horizontal velocity ----------
  const sprinting = (btn & BTN.SPRINT) !== 0 && mz > 0 && !s.crouched;
  const base = s.crouched && !sliding ? MOVE2.crouchSpeed : sprinting ? MOVE.sprintSpeed : MOVE.walkSpeed;
  const topSpeed = base * s.speedMul * inputMag;

  if (s.wallRunning && wallTangent) {
    const along = v.x * wallTangent.x + v.z * wallTangent.z;
    const sp = clamp(Math.max(along, W.speed * s.speedMul), 0, W.maxSpeed);
    v.x = wallTangent.x * sp - s.wallNx * W.stick;
    v.z = wallTangent.z * sp - s.wallNz * W.stick;
  } else if ((s.grounded || sliding) && s.hook.phase !== 2) {
    const speed = Math.hypot(v.x, v.z);
    const fr = sliding ? MOVE2.slide.friction : MOVE.groundFriction;
    if (speed > 0) {
      const k = Math.max(speed - speed * fr * DT, 0) / speed;
      v.x *= k; v.z *= k;
    }
    accelerate(v, wishX, wishZ, sliding ? Math.hypot(v.x, v.z) : topSpeed, sliding ? MOVE2.slide.steerAccel : MOVE.groundAccel);
  } else {
    accelerate(v, wishX, wishZ, topSpeed, MOVE.airAccel);
  }

  // ---------- grapple forces ----------
  if (s.hook.phase === 2) {
    const hk = s.hook;
    const ax = hk.ox + hk.dx * hk.total, ay = hk.oy + hk.dy * hk.total, az = hk.oz + hk.dz * hk.total;
    const rx = ax - s.pos.x, ry = ay - s.pos.y, rz = az - s.pos.z;
    const dist = Math.hypot(rx, ry, rz);
    if (dist < H.minDist) hookRelease(s, H.cooldown);
    else {
      const ux = rx / dist, uy = ry / dist, uz = rz / dist;
      v.x += ux * H.pull * DT; v.y += uy * H.pull * DT; v.z += uz * H.pull * DT;
      hk.rope = Math.min(hk.rope, dist);
      // rope is inextensible: strip velocity that moves away from the anchor
      const outward = -(v.x * ux + v.y * uy + v.z * uz);
      if (outward > 0 && dist >= hk.rope - 0.05) { v.x += ux * outward; v.y += uy * outward; v.z += uz * outward; }
      const sp = Math.hypot(v.x, v.y, v.z);
      if (sp > H.maxSpeed) { const k = H.maxSpeed / sp; v.x *= k; v.y *= k; v.z *= k; }
      s.grounded = false;
    }
  }

  // ---------- gravity ----------
  if (s.wallRunning) {
    const target = -Math.min(W.maxFall, Math.max(0, s.wallTime - W.holdTime) * W.gravity);
    v.y += clamp(target - v.y, -30 * DT, 30 * DT);
  }
  else {
    const zs = phys.activeZones.length ? phys.gravityScaleAt(s.pos.x, s.pos.y, s.pos.z) : 1;
    v.y = Math.max(v.y - MOVE.gravity * zs * (s.hook.phase === 2 ? H.gravityScale : 1) * DT, -MOVE.terminalVelocity);
    if (zs < 0) v.y = Math.min(v.y, ZONE.maxRise);   // an updraft lifts, it does not launch
  }

  // ---------- move through the world ----------
  // While standing we glue the capsule to the floor at a constant skin height instead of pushing it into the
  // floor with gravity every tick (which makes the controller jitter).
  let dy = v.y * DT;
  const stuckToGround = s.airTicks === 0 && v.y <= 0 && s.hook.phase !== 2 && !s.wallRunning;
  if (stuckToGround) {
    const gap = probeGround(s, pb, phys, SNAP_DOWN);
    dy = gap !== null ? -Math.max(0, gap - GROUND_SKIN) : v.y * DT;
  }
  const desired = { x: v.x * DT, y: dy, z: v.z * DT };
  phys.controller.computeColliderMovement(pb.collider, desired, undefined, QUERY_GROUPS);
  const m = phys.controller.computedMovement();
  const p = pb.body.translation();
  const np = { x: p.x + m.x, y: p.y + m.y, z: p.z + m.z };
  pb.body.setTranslation(np, true);
  phys.sync();
  // invisible play-volume walls and ceiling (maps are open-topped; momentum tricks must not carry players out)
  const B = phys.bounds;
  let clamped = false;
  if (np.x < B.min.x) { np.x = B.min.x; if (v.x < 0) v.x = 0; clamped = true; } else if (np.x > B.max.x) { np.x = B.max.x; if (v.x > 0) v.x = 0; clamped = true; }
  if (np.z < B.min.z) { np.z = B.min.z; if (v.z < 0) v.z = 0; clamped = true; } else if (np.z > B.max.z) { np.z = B.max.z; if (v.z > 0) v.z = 0; clamped = true; }
  if (np.y > B.max.y) { np.y = B.max.y; if (v.y > 0) v.y = 0; clamped = true; }
  if (clamped) { pb.body.setTranslation(np, true); phys.sync(); }
  if (phys.activePortals.length) {
    const out = portalTransit(s, phys, p, np);
    if (out) { np.x = out.x; np.y = out.y; np.z = out.z; pb.body.setTranslation(np, true); phys.sync(); }
  }
  s.pos = np;
  if (stuckToGround) {
    // the controller sometimes lifts the capsule a few cm; if we were standing, glue back down within the same tick
    const gap = probeGround(s, pb, phys, SNAP_DOWN);
    if (gap !== null && gap > GROUND_SKIN + 0.004) {
      np.y -= gap - GROUND_SKIN;
      pb.body.setTranslation(np, true);
      phys.sync();
    }
  }

  const wasGrounded = s.grounded;
  const fallSpeed = -v.y;
  // clip velocity only where the controller moved us LESS than asked (blocked); depenetration shoves must not become velocity
  if (Math.abs(m.x) < Math.abs(desired.x) - 1e-4) v.x = m.x / DT;
  if (Math.abs(m.z) < Math.abs(desired.z) - 1e-4) v.z = m.z / DT;
  if (!stuckToGround && m.y < desired.y - 1e-4 && v.y > 0) v.y = 0; // bonked head
  const gapNow = v.y <= 0.5 ? probeGround(s, pb, phys, GROUND_TOLERANCE) : null;
  const grounded = gapNow !== null;
  if (grounded && v.y <= 0) v.y = 0;
  s.grounded = grounded;
  s.airTicks = grounded ? 0 : Math.min(s.airTicks + 1, 99);

  if (grounded) {
    s.airJumps = MOVE2.airJumps;
    if (!wasGrounded) { s.landSpeed = Math.max(0, fallSpeed); s.events |= EV.LAND; }
    if (s.wallRunning) wallRunEnd(s);
  }
}

/** Quake-style accelerate: only add speed along the wish direction up to the cap. */
function accelerate(v: Vec3, wx: number, wz: number, topSpeed: number, accel: number): void {
  if (topSpeed <= 0) return;
  const wl = Math.hypot(wx, wz);
  if (wl === 0) return;
  const dx = wx / wl, dz = wz / wl;
  const current = v.x * dx + v.z * dz;
  const add = topSpeed - current;
  if (add <= 0) return;
  const a = Math.min(accel * topSpeed * DT, add);
  v.x += dx * a; v.z += dz * a;
}
