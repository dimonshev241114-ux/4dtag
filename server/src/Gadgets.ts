import { GADGETS, GADGET_ORDER, GADGET_TUNING as T, PLAYER, ROUND, TICK_RATE, VF, eyeOffset, type GadgetId, type ServerMsg } from '@4dtag/shared';
import type { GameSim } from './GameSim';
import type { Round } from './Round';

const secs = (s: number) => Math.round(s * TICK_RATE);

interface PState {
  cd: Record<GadgetId, number>;      // ticks until usable
  invis: number; boost: number; slow: number; slowImmune: number;  // ticks remaining
  ammo: number;
}
interface Decoy { owner: number; x: number; y: number; z: number; yaw: number; ticks: number; moving: boolean }

export type UseResult = { ok: true } | { ok: false; why: string };

/**
 * Server-side gadget rules. Clients only say "use gadget X"; everything else (cooldowns, ammo, aim, hits, effects) is
 * decided here from the authoritative simulation state.
 */
export class GadgetSystem {
  private st = new Map<number, PState>();
  private decoys: Decoy[] = [];

  constructor(private sim: GameSim, private round: Round, private emit: (msg: ServerMsg) => void) {
    for (const id of sim.ids()) this.st.set(id, {
      cd: { invis: 0, boost: 0, decoy: 0, blink: 0, freeze: 0 }, invis: 0, boost: 0, slow: 0, slowImmune: 0, ammo: T.freeze.ammo,
    });
  }

  remove(id: number): void {
    this.st.delete(id);
    this.decoys = this.decoys.filter((d) => d.owner !== id);
  }

  use(id: number, g: GadgetId): UseResult {
    const s = this.st.get(id), ps = this.sim.stateOf(id), role = this.round.roleOf(id);
    if (!s || !ps || !role) return { ok: false, why: 'not in match' };
    if (!this.round.canAct(id)) return { ok: false, why: 'Gadgets are not available right now' };
    const def = GADGETS[g];
    if (!def.roles.includes(role)) return { ok: false, why: `${def.name} is not available to your role` };
    if (s.cd[g] > 0) return { ok: false, why: `${def.name} is recharging` };

    switch (g) {
      case 'invis': s.invis = secs(def.duration); break;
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
    s.cd[g] = secs(def.cooldown);
    return { ok: true };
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
      if (s.slowImmune > 0) s.slowImmune--;
      if (s.slow > 0 && --s.slow === 0) s.slowImmune = secs(T.freeze.immuneSeconds);
      this.sim.setSpeedMul(id, (s.boost > 0 ? T.boostMul : 1) * (s.slow > 0 ? T.freeze.slowMul : 1));
    }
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
    return (s.invis > 0 ? VF.INVIS : 0) | (s.slow > 0 ? VF.SLOWED : 0) | (s.boost > 0 ? VF.BOOST : 0);
  }
  isInvisible(id: number): boolean { return (this.st.get(id)?.invis ?? 0) > 0; }

  /** An invisible player is only sent to viewers standing close to them (shimmer); otherwise they are simply absent. */
  canSee(viewer: number, target: number): boolean {
    if (!this.isInvisible(target)) return true;
    if (viewer === target) return true;
    const a = this.sim.stateOf(viewer), b = this.sim.stateOf(target);
    if (!a || !b) return false;
    return Math.hypot(a.pos.x - b.pos.x, a.pos.y - b.pos.y, a.pos.z - b.pos.z) <= T.invisRevealRadius;
  }

  /** [cooldown s, active s, ammo] for each gadget in GADGET_ORDER, for the owner's HUD. */
  status(id: number): number[] {
    const s = this.st.get(id); if (!s) return [];
    const f = (t: number) => Math.round(t / TICK_RATE * 10) / 10;
    const active: Record<GadgetId, number> = { invis: s.invis, boost: s.boost, decoy: this.decoys.find((d) => d.owner === id)?.ticks ?? 0, blink: 0, freeze: s.slow > 0 ? 0 : 0 };
    const out: number[] = [];
    for (const g of GADGET_ORDER) out.push(f(s.cd[g]), f(active[g]), g === 'freeze' ? s.ammo : -1);
    return out;
  }
  /** [owner, x, y, z, yaw, moving] */
  decoyField(): number[][] {
    return this.decoys.map((d) => [d.owner, Math.round(d.x * 1000) / 1000, Math.round(d.y * 1000) / 1000, Math.round(d.z * 1000) / 1000, Math.round(d.yaw * 1000) / 1000, d.moving ? 1 : 0]);
  }
  /** test/debug */
  peek(id: number): Readonly<PState> | undefined { return this.st.get(id); }
}
