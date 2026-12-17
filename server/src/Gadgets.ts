import { CLASSES, GADGETS, GADGET_ORDER, GADGET_TUNING as T, GRENADES, PLAYER, ROUND, TICK_RATE, VF, eyeOffset, isGrenade, type ClassId, type GadgetId, type GrenadeId, type ServerMsg } from '@4dtag/shared';
import type { GameSim } from './GameSim';
import type { Round } from './Round';

const secs = (s: number) => Math.round(s * TICK_RATE);

interface PState {
  cd: Record<GadgetId, number>;      // ticks until usable
  invis: number; boost: number; slow: number; slowImmune: number; phase: number;  // ticks remaining
  ammo: number;
  /** grenade charges left */
  gren: Partial<Record<GadgetId, number>>;
  /** ticks of flashbang slow/blind remaining */
  flash: number;
  /** class passives */
  cdMul: number;
  /** gadgets this player may use (null = anything their role allows) */
  loadout: Set<GadgetId> | null;
}
interface Grenade { owner: number; g: GrenadeId; x: number; y: number; z: number; vx: number; vy: number; vz: number; fuse: number; landed: boolean }
interface Zone { owner: number; x: number; y: number; z: number; r: number; ticks: number }
interface Decoy { owner: number; x: number; y: number; z: number; yaw: number; ticks: number; moving: boolean }

export type UseResult = { ok: true } | { ok: false; why: string };

/**
 * Server-side gadget rules. Clients only say "use gadget X"; everything else (cooldowns, ammo, aim, hits, effects) is
 * decided here from the authoritative simulation state.
 */
export class GadgetSystem {
  private st = new Map<number, PState>();
  private decoys: Decoy[] = [];
  private grenades: Grenade[] = [];
  private smokes: Zone[] = [];
  private cryos: Zone[] = [];

  /** `classOf` is optional: without it every player may use every gadget their role allows (as in the early phases). */
  constructor(private sim: GameSim, private round: Round, private emit: (msg: ServerMsg) => void, classOf?: Map<number, ClassId>) {
    for (const id of sim.ids()) {
      const cls = classOf?.get(id);
      const def = cls ? CLASSES[cls] : null;
      const role = round.roleOf(id);
      const loadout = def ? new Set<GadgetId>(def.loadout) : null;
      const bonus = def?.ammoBonus ?? 0;
      const gren: Partial<Record<GadgetId, number>> = {};
      for (const g of GRENADES) if (loadout ? loadout.has(g) : !!role && GADGETS[g].roles.includes(role)) gren[g] = T[g].ammo + bonus;
      this.st.set(id, {
        cd: { invis: 0, boost: 0, decoy: 0, blink: 0, freeze: 0, flash: 0, smoke: 0, emp: 0, cryo: 0, phase: 0 }, invis: 0, boost: 0, slow: 0, slowImmune: 0, phase: 0,
        ammo: T.freeze.ammo + bonus, gren, flash: 0, cdMul: def?.cdMul ?? 1, loadout,
      });
    }
  }

  remove(id: number): void {
    this.st.delete(id);
    this.decoys = this.decoys.filter((d) => d.owner !== id);
    this.grenades = this.grenades.filter((g) => g.owner !== id);
  }

  use(id: number, g: GadgetId): UseResult {
    const s = this.st.get(id), ps = this.sim.stateOf(id), role = this.round.roleOf(id);
    if (!s || !ps || !role) return { ok: false, why: 'not in match' };
    if (!this.round.canAct(id)) return { ok: false, why: 'Gadgets are not available right now' };
    const def = GADGETS[g];
    if (!def.roles.includes(role)) return { ok: false, why: `${def.name} is not available to your role` };
    if (s.loadout && !s.loadout.has(g)) return { ok: false, why: `${def.name} is not in your class loadout` };
    if (s.cd[g] > 0) return { ok: false, why: `${def.name} is recharging` };

    if (isGrenade(g)) {
      if ((s.gren[g] ?? 0) <= 0) return { ok: false, why: `${def.name}: no grenades left` };
      s.gren[g] = (s.gren[g] ?? 0) - 1;
      this.throwGrenade(id, g);
      s.cd[g] = secs(def.cooldown * s.cdMul);
      return { ok: true };
    }
    switch (g) {
      case 'invis': s.invis = secs(def.duration); break;
      case 'phase': s.phase = secs(def.duration); break;
      case 'boost': s.boost = secs(def.duration); break;
      case 'decoy': {
        this.decoys = this.decoys.filter((d) => d.owner !== id); // one at a time
        this.decoys.push({ owner: id, x: ps.pos.x, y: ps.pos.y, z: ps.pos.z, yaw: ps.yaw, ticks: secs(def.duration), moving: true });
        break;
      }
      case 'blink': {
        const dest = this.blinkDestination(id);
        if (!dest) return { ok: false, why: 'No room to teleport there' };
        const from = [ps.pos.x, ps.pos.y, ps.pos.z];
        this.sim.blinkTo(id, dest);
        this.emit({ t: 'fx', k: 'blink', by: id, a: from, b: [dest.x, dest.y, dest.z] });
        break;
      }
      case 'freeze': {
        if (s.ammo <= 0) return { ok: false, why: 'Freeze Gun is out of ammo' };
        s.ammo--;
        this.fireFreeze(id, s);
        break;
      }
    }
    s.cd[g] = secs(def.cooldown * s.cdMul);
    return { ok: true };
  }

  // ---------- grenades ----------
  private throwGrenade(id: number, g: GrenadeId): void {
    const a = this.aim(id), G = T.grenade;
    // start a little in front of the eye, but never behind a wall that is right in front of us
    const wall = this.sim.rayFrom(id, a.ox, a.oy, a.oz, a.dx, a.dy, a.dz, 0.7);
    const f = wall === null ? 0.6 : Math.max(0, wall - 0.2);
    let vx = a.dx, vy = a.dy + G.up, vz = a.dz;
    const n = Math.hypot(vx, vy, vz) || 1; vx = vx / n * G.speed; vy = vy / n * G.speed; vz = vz / n * G.speed;
    const gr: Grenade = { owner: id, g, x: a.ox + a.dx * f, y: a.oy + a.dy * f - 0.1, z: a.oz + a.dz * f, vx, vy, vz, fuse: secs(T[g].fuse), landed: false };
    this.grenades.push(gr);
    this.emit({ t: 'fx', k: 'throw', g, by: id, a: [gr.x, gr.y, gr.z], b: [vx, vy, vz] });
  }

  private tickGrenades(): void {
    if (this.grenades.length === 0) return;
    const dt = 1 / TICK_RATE, G = T.grenade;
    this.grenades = this.grenades.filter((gr) => {
      if (!gr.landed) {
        gr.vy -= G.gravity * dt;
        const sx = gr.vx * dt, sy = gr.vy * dt, sz = gr.vz * dt, len = Math.hypot(sx, sy, sz) || 1e-6;
        const hit = this.sim.rayFrom(gr.owner, gr.x, gr.y, gr.z, sx / len, sy / len, sz / len, len + G.radius);
        if (hit !== null) {
          const back = Math.max(0, hit - G.radius);
          gr.x += sx / len * back; gr.y += sy / len * back; gr.z += sz / len * back;
          gr.landed = true; gr.vx = gr.vy = gr.vz = 0;
          this.emit({ t: 'fx', k: 'land', g: gr.g, by: gr.owner, a: [gr.x, gr.y, gr.z], b: [0, 0, 0] });
        } else { gr.x += sx; gr.y += sy; gr.z += sz; }
      }
      if (--gr.fuse > 0) return true;
      this.burst(gr);
      return false;
    });
  }

  private burst(gr: Grenade): void {
    const pos = [gr.x, gr.y, gr.z];
    const v: number[] = [];
    switch (gr.g) {
      case 'flash': {
        const F = T.flash;
        for (const id of this.sim.ids()) {
          if (id === gr.owner || !this.round.canAct(id)) continue;
          const ps = this.sim.stateOf(id), s = this.st.get(id); if (!ps || !s) continue;
          const ex = ps.pos.x, ey = ps.pos.y + eyeOffset(ps), ez = ps.pos.z;
          const dx = gr.x - ex, dy = gr.y - ey, dz = gr.z - ez, d = Math.hypot(dx, dy, dz);
          if (d > F.radius || d < 1e-3) continue;
          // blocked by geometry between the grenade and the eyes?
          const wall = this.sim.rayFrom(gr.owner, gr.x, gr.y, gr.z, -dx / d, -dy / d, -dz / d, d);
          if (wall !== null && wall < d - 0.4) continue;
          const cp = Math.cos(ps.pitch), vfx = -Math.sin(ps.yaw) * cp, vfy = Math.sin(ps.pitch), vfz = -Math.cos(ps.yaw) * cp;
          const facing = (vfx * dx + vfy * dy + vfz * dz) / d;            // 1 = looking straight at it
          const k = 0.35 + 0.65 * Math.max(0, facing);
          const secsBlind = F.maxSeconds * Math.pow(1 - d / F.radius, 0.7) * k;
          if (secsBlind < F.minSeconds) continue;
          s.flash = Math.max(s.flash, secs(secsBlind));
          v.push(id, Math.round(secsBlind * 10) / 10);
        }
        break;
      }
      case 'smoke': this.smokes.push({ owner: gr.owner, x: gr.x, y: gr.y, z: gr.z, r: T.smoke.radius, ticks: secs(GADGETS.smoke.duration) }); break;
      case 'cryo': this.cryos.push({ owner: gr.owner, x: gr.x, y: gr.y, z: gr.z, r: T.cryo.radius, ticks: secs(GADGETS.cryo.duration) }); break;
      case 'emp': {
        const E = T.emp;
        for (const id of this.sim.ids()) {
          if (id === gr.owner || this.round.roleOf(id) !== 'runner') continue;
          const ps = this.sim.stateOf(id), s = this.st.get(id); if (!ps || !s) continue;
          if (Math.hypot(ps.pos.x - gr.x, ps.pos.y - gr.y, ps.pos.z - gr.z) > E.radius) continue;
          s.invis = 0; s.boost = 0; s.phase = 0;
          this.decoys = this.decoys.filter((d) => d.owner !== id);
          for (const g of GADGET_ORDER) s.cd[g] = Math.max(s.cd[g], secs(E.cooldownPenalty));
          v.push(id, E.cooldownPenalty);
        }
        break;
      }
    }
    this.emit({ t: 'fx', k: 'burst', g: gr.g, by: gr.owner, a: pos, b: [T[gr.g].radius, gr.g === 'smoke' ? GADGETS.smoke.duration : gr.g === 'cryo' ? GADGETS.cryo.duration : 0, 0], v });
  }

  private inCryo(id: number): boolean {
    const ps = this.sim.stateOf(id);
    return !!ps && this.cryos.some((z) => Math.hypot(ps.pos.x - z.x, ps.pos.z - z.z) <= z.r && Math.abs(ps.pos.y - z.y) <= 3.5);
  }
  private inSmoke(id: number): boolean {
    const ps = this.sim.stateOf(id);
    return !!ps && this.smokes.some((z) => Math.hypot(ps.pos.x - z.x, ps.pos.y - z.y, ps.pos.z - z.z) <= z.r);
  }

  // ---------- aiming helpers ----------
  private aim(id: number) {
    const ps = this.sim.stateOf(id)!;
    const cp = Math.cos(ps.pitch);
    return { ox: ps.pos.x, oy: ps.pos.y + eyeOffset(ps), oz: ps.pos.z, dx: -Math.sin(ps.yaw) * cp, dy: Math.sin(ps.pitch), dz: -Math.cos(ps.yaw) * cp };
  }

  private blinkDestination(id: number): { x: number; y: number; z: number } | null {
    const ps = this.sim.stateOf(id)!;
    const a = this.aim(id);
    // look slightly beyond the range so a wall just past it still keeps its clearance
    const hit = this.sim.rayFrom(id, a.ox, a.oy, a.oz, a.dx, a.dy, a.dz, T.blinkRange + T.blinkClearance);
    const d = Math.min(T.blinkRange, (hit ?? Infinity) - T.blinkClearance);
    if (d < 1.0) return null;                       // wall right in front of you
    const cx = a.ox + a.dx * d, cy = a.oy + a.dy * d - eyeOffset(ps), cz = a.oz + a.dz * d;   // new capsule centre
    const half = ps.halfCyl + PLAYER.radius;
    let feetY = cy - half;
    // never end up inside the floor: if ground is just below the target, stand on it
    const down = this.sim.rayFrom(id, cx, cy, cz, 0, -1, 0, 3);
    if (down !== null) feetY = Math.max(feetY, cy - down + 0.02);
    return { x: cx, y: feetY, z: cz };
  }

  private fireFreeze(id: number, s: PState): void {
    const a = this.aim(id);
    const tid = this.round.taggerId;
    const wall = this.sim.rayFrom(id, a.ox, a.oy, a.oz, a.dx, a.dy, a.dz, T.freeze.range);
    const reach = wall ?? T.freeze.range;
    const tp = this.sim.stateOf(tid);
    let hitT = -1;
    if (tp && tid !== id && this.round.canAct(tid)) {
      for (let t = 0.5; t <= reach; t += 0.25) {
        const px = a.ox + a.dx * t, py = a.oy + a.dy * t, pz = a.oz + a.dz * t;
        const cy = Math.min(Math.max(py, tp.pos.y - tp.halfCyl), tp.pos.y + tp.halfCyl);
        if (Math.hypot(px - tp.pos.x, pz - tp.pos.z, py - cy) <= T.freeze.hitRadius) { hitT = t; break; }
      }
    }
    const end = hitT >= 0 ? hitT : reach;
    let landed = false;
    if (hitT >= 0) {
      const ts = this.st.get(tid);
      if (ts && ts.slow === 0 && ts.slowImmune === 0) { ts.slow = secs(GADGETS.freeze.duration); landed = true; }
      // else: tagger is already slowed or in the post-slow immunity window: the shot is wasted
    }
    this.emit({ t: 'fx', k: 'freeze', by: id, a: [a.ox, a.oy, a.oz], b: [a.ox + a.dx * end, a.oy + a.dy * end, a.oz + a.dz * end], hit: landed });
    void s;
  }

  // ---------- per tick ----------
  tick(): void {
    for (const [id, s] of this.st) {
      for (const g of GADGET_ORDER) if (s.cd[g] > 0) s.cd[g]--;
      if (s.invis > 0) s.invis--;
      if (s.boost > 0) s.boost--;
      if (s.phase > 0) s.phase--;
      if (s.slowImmune > 0) s.slowImmune--;
      if (s.slow > 0 && --s.slow === 0) s.slowImmune = secs(T.freeze.immuneSeconds);
      if (s.flash > 0) s.flash--;
      const cryo = this.cryos.length > 0 && this.round.roleOf(id) === 'tagger' && this.inCryo(id);
      this.sim.setSpeedMul(id, (s.boost > 0 ? T.boostMul : 1) * (s.slow > 0 ? T.freeze.slowMul : 1) * (s.flash > 0 ? T.flash.slowMul : 1) * (cryo ? T.cryo.slowMul : 1) * (s.phase > 0 ? T.phase.speedMul : 1));
    }
    this.tickGrenades();
    this.smokes = this.smokes.filter((z) => --z.ticks > 0);
    this.cryos = this.cryos.filter((z) => --z.ticks > 0);
    this.tickDecoys();
  }

  private tickDecoys(): void {
    if (this.decoys.length === 0) return;
    const tid = this.round.taggerId;
    const tp = this.sim.stateOf(tid);
    const step = T.decoySpeed / TICK_RATE;
    this.decoys = this.decoys.filter((d) => {
      if (--d.ticks <= 0) { this.emit({ t: 'fx', k: 'pop', by: d.owner, a: [d.x, d.y, d.z], b: [d.x, d.y, d.z], hit: false }); return false; }
      const dx = -Math.sin(d.yaw), dz = -Math.cos(d.yaw);
      if (d.moving) {
        const wall = this.sim.rayFrom(d.owner, d.x, d.y, d.z, dx, 0, dz, step + 0.5);
        if (wall !== null) d.moving = false; else { d.x += dx * step; d.z += dz * step; }
      }
      // follow the ground (walk off ledges by falling)
      const down = this.sim.rayFrom(d.owner, d.x, d.y, d.z, 0, -1, 0, 3);
      const target = down === null ? d.y - 0.3 : d.y - down + 0.9;
      d.y += Math.max(-0.3, Math.min(0.3, target - d.y));
      // the tagger touching a decoy pops it
      if (tp && this.round.canAct(tid) && Math.hypot(tp.pos.x - d.x, tp.pos.z - d.z) <= ROUND.captureRadius && Math.abs(tp.pos.y - d.y) <= ROUND.captureDy) {
        this.emit({ t: 'fx', k: 'pop', by: d.owner, a: [d.x, d.y, d.z], b: [d.x, d.y, d.z], hit: true });
        return false;
      }
      return true;
    });
  }

  // ---------- what clients get to know ----------
  /** Flag bits describing a player's gadget effects for remote rendering. */
  flags(id: number): number {
    const s = this.st.get(id); if (!s) return 0;
    const cryo = this.cryos.length > 0 && this.round.roleOf(id) === 'tagger' && this.inCryo(id);
    return (s.invis > 0 || s.phase > 0 ? VF.INVIS : 0) | (s.slow > 0 || cryo ? VF.SLOWED : 0) | (s.boost > 0 ? VF.BOOST : 0);
  }
  isInvisible(id: number): boolean { const s = this.st.get(id); return !!s && (s.invis > 0 || s.phase > 0); }
  /** how close a viewer must be to notice a hidden player: 4D Shift hides much better than plain invisibility */
  private revealRadius(id: number): number { return (this.st.get(id)?.phase ?? 0) > 0 ? T.phase.revealRadius : T.invisRevealRadius; }

  /** An invisible player is only sent to viewers standing close to them (shimmer); otherwise they are simply absent. */
  canSee(viewer: number, target: number): boolean {
    if (viewer === target) return true;
    const inv = this.isInvisible(target);
    const smoky = this.smokes.length > 0 && (this.inSmoke(target) || this.inSmoke(viewer));
    if (!inv && !smoky) return true;
    const a = this.sim.stateOf(viewer), b = this.sim.stateOf(target);
    if (!a || !b) return false;
    const d = Math.hypot(a.pos.x - b.pos.x, a.pos.y - b.pos.y, a.pos.z - b.pos.z);
    if (inv && d > this.revealRadius(target)) return false;
    if (smoky && d > T.smoke.seeWithin) return false;
    return true;
  }

  /** [cooldown s, active s, ammo] for each gadget in GADGET_ORDER, for the owner's HUD. */
  status(id: number): number[] {
    const s = this.st.get(id); if (!s) return [];
    const f = (t: number) => Math.round(t / TICK_RATE * 10) / 10;
    const own = (zs: Zone[]) => zs.filter((z) => z.owner === id).reduce((m, z) => Math.max(m, z.ticks), 0);
    const active: Record<GadgetId, number> = { invis: s.invis, boost: s.boost, decoy: this.decoys.find((d) => d.owner === id)?.ticks ?? 0, blink: 0, freeze: 0, flash: 0, smoke: own(this.smokes), emp: 0, cryo: own(this.cryos), phase: s.phase };
    const out: number[] = [];
    for (const g of GADGET_ORDER) out.push(f(s.cd[g]), f(active[g]), g === 'freeze' ? s.ammo : s.gren[g] ?? -1);
    return out;
  }
  /** [owner, x, y, z, yaw, moving] */
  decoyField(): number[][] {
    return this.decoys.map((d) => [d.owner, Math.round(d.x * 1000) / 1000, Math.round(d.y * 1000) / 1000, Math.round(d.z * 1000) / 1000, Math.round(d.yaw * 1000) / 1000, d.moving ? 1 : 0]);
  }
  /** test/debug: drop a grenade that has already landed at a point (fuse = ticks). */
  spawnLanded(owner: number, g: GrenadeId, x: number, y: number, z: number, fuse = 1): void {
    this.grenades.push({ owner, g, x, y, z, vx: 0, vy: 0, vz: 0, fuse, landed: true });
  }
  /** test/debug */
  peek(id: number): Readonly<PState> | undefined { return this.st.get(id); }
}
