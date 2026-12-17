import { initRapier, ROUND, TICK_RATE, BTN, DEFAULT_MAP_ID, getMap, GADGETS, GADGET_ORDER, GADGET_TUNING as T, VF, decodeView, type ServerMsg } from '@4dtag/shared';
import { GameSim } from '../src/GameSim';
import { Round } from '../src/Round';
import { GadgetSystem } from '../src/Gadgets';

let fails = 0;
const ok = (n: string, c: boolean, i = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${i ? '  ' + i : ''}`); if (!c) fails++; };
const map = getMap(DEFAULT_MAP_ID)!;
const S = TICK_RATE;
const FWD_Z = Math.PI - 0.0001;   // facing +z (forward = (-sin yaw, -cos yaw))
const FWD_NZ = 0;                 // facing -z

/** player 1 = tagger, 2.. = runners. Round already active. */
function setup(n = 3) {
  const sim = new GameSim(DEFAULT_MAP_ID);
  const ids = Array.from({ length: n }, (_, i) => i + 1);
  ids.forEach((id, i) => sim.addPlayer(id, i));
  const notices: string[] = [];
  const round = new Round(sim, ids, 1, 600, { name: (i) => `P${i}`, notice: (m) => notices.push(m) }, 0.05);
  const fx: ServerMsg[] = [];
  const gad = new GadgetSystem(sim, round, (m) => fx.push(m));
  const seq = new Map<number, number>();
  const step = (inputs: Record<number, [number, number, number, number, number]> = {}) => {
    for (const id of ids) {
      const i = inputs[id]; if (!i) continue;
      const q = seq.get(id) ?? 0; seq.set(id, q + 1);
      sim.pushInputs(id, [[q, i[0], i[1], i[2], i[3], i[4]]]);
    }
    sim.tick(); round.tick(); gad.tick();
  };
  const run = (k: number, inputs: Record<number, [number, number, number, number, number]> = {}) => { for (let i = 0; i < k; i++) step(inputs); };
  const put = (id: number, x: number, y: number, z: number) => sim.teleport(id, { x, y, z });
  const look = (id: number, yaw: number, pitch = 0) => { const s = sim.stateOf(id)!; s.yaw = yaw; s.pitch = pitch; };
  run(10);                                  // countdown ends
  return { sim, round, gad, ids, notices, fx, step, run, put, look };
}
const dist = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);

(async () => {
  await initRapier();

  // ---------- availability / validation ----------
  {
    const t = setup();
    ok('round active before gadget tests', t.round.phase === 'active');
    ok('tagger cannot use Invisibility', !t.gad.use(1, 'invis').ok);
    ok('tagger cannot use the Freeze Gun', !t.gad.use(1, 'freeze').ok);
    ok('tagger cannot use the Decoy', !t.gad.use(1, 'decoy').ok);
    ok('runner can use Invisibility', t.gad.use(2, 'invis').ok);
    const again = t.gad.use(2, 'invis');
    ok('using it again is refused while recharging', !again.ok && /recharging/.test((again as { why: string }).why));
    t.run(Math.ceil(GADGETS.invis.cooldown * S) + 2);
    ok('usable again after the cooldown', t.gad.use(2, 'invis').ok);
    ok('unknown player cannot use gadgets', !t.gad.use(99, 'boost').ok);
    t.sim.dispose();
    const c = setup();
    const cd = new Round(c.sim, [1, 2, 3], 1, 60, { name: () => '', notice: () => {} }, 5);   // a fresh round in countdown
    const g2 = new GadgetSystem(c.sim, cd, () => {});
    ok('no gadgets during the countdown', !g2.use(2, 'boost').ok);
    c.sim.dispose();
  }
  {
    const t = setup();
    // caught runners cannot use gadgets
    t.put(1, 0, 0.1, 0); t.put(2, 1, 0.1, 0); t.put(3, 30, 0.1, 30); t.step();
    ok('setup: runner 2 caught', t.round.isCaught(2));
    ok('imprisoned runner cannot use gadgets', !t.gad.use(2, 'boost').ok);
    t.sim.dispose();
  }

  // ---------- speed boost ----------
  {
    const t = setup();
    t.put(1, 40, 0.1, -40); t.put(2, -50, 0.1, -55); t.put(3, 30, 0.1, 30); t.run(30);
    const run1s = (id: number, yaw: number) => { const a = { ...t.sim.stateOf(id)! .pos }; t.run(60, { [id]: [0, 1, yaw, 0, BTN.SPRINT] }); return dist(a, t.sim.stateOf(id)!.pos); };
    run1s(2, FWD_Z); // warm up to full speed
    const base = run1s(2, FWD_Z);
    t.put(2, -50, 0.1, -55); t.run(10);
    t.gad.use(2, 'boost'); t.step();
    ok('boost sets speedMul to 1.5', Math.abs(t.sim.stateOf(2)!.speedMul - T.boostMul) < 1e-9);
    ok('boost flag is broadcast', (t.gad.flags(2) & VF.BOOST) !== 0);
    run1s(2, FWD_Z);
    const boosted = run1s(2, FWD_Z);
    ok('boosted player covers ~1.5x the distance', boosted / base > 1.3 && boosted / base < 1.7, `${boosted.toFixed(2)} vs ${base.toFixed(2)} m/s`);
    t.run(Math.ceil(GADGETS.boost.duration * S));
    ok('boost expires and speedMul returns to 1', t.sim.stateOf(2)!.speedMul === 1 && (t.gad.flags(2) & VF.BOOST) === 0);
    t.sim.dispose();
  }

  // ---------- invisibility ----------
  {
    const t = setup(3);
    t.put(1, 0, 0.1, 0); t.put(2, 20, 0.1, 0); t.put(3, -30, 0.1, 30);
    ok('visible before using it', t.gad.canSee(1, 2));
    t.gad.use(2, 'invis');
    ok('invisible player is hidden from a distant tagger', !t.gad.canSee(1, 2));
    ok('...and from other runners', !t.gad.canSee(3, 2));
    ok('...but always visible to themselves', t.gad.canSee(2, 2));
    t.put(1, 20 + T.invisRevealRadius - 0.5, 0.1, 0);
    ok('revealed (shimmer) when the tagger is within 3 m', t.gad.canSee(1, 2));
    ok('shimmer carries the INVIS flag so clients can draw a ghost', (t.gad.flags(2) & VF.INVIS) !== 0);
    // snapshot-level: the position really is not in the packet
    t.put(1, 0, 0.1, 0);
    const snaps = t.sim.snapshots(t.round.snapField(), { canSee: (v, x) => t.round.canSee(v, x) && t.gad.canSee(v, x), flags: (i) => t.gad.flags(i) });
    const o = (snaps.get(1) as Extract<ServerMsg, { t: 'snap' }>).o;
    ok('tagger snapshot contains only the other visible runner', o.length === 1 && o[0]![0] === 3, `ids ${o.map((v) => v[0])}`);
    const sn2 = t.sim.snapshots(t.round.snapField(), { canSee: (v, x) => t.round.canSee(v, x) && t.gad.canSee(v, x), flags: (i) => t.gad.flags(i) });
    t.put(1, 21, 0.1, 0);
    const near = (t.sim.snapshots(t.round.snapField(), { canSee: (v, x) => t.round.canSee(v, x) && t.gad.canSee(v, x), flags: (i) => t.gad.flags(i) }).get(1) as Extract<ServerMsg, { t: 'snap' }>).o.map(decodeView).find((v) => v!.id === 2);
    ok('near the tagger the invisible player is sent with the INVIS flag', !!near && (near.flags & VF.INVIS) !== 0);
    void sn2;
    t.run(Math.ceil(GADGETS.invis.duration * S) + 2);
    t.put(1, 0, 0.1, 0);
    ok('invisibility expires', t.gad.canSee(1, 2));
    t.sim.dispose();
  }

  // ---------- decoy ----------
  {
    const t = setup(3);
    t.put(1, -40, 0.1, -40); t.put(2, 0, 0.1, 0); t.put(3, 30, 0.1, 30);
    t.look(2, FWD_Z);
    t.gad.use(2, 'decoy');
    ok('decoy appears in the snapshot field', t.gad.decoyField().length === 1 && t.gad.decoyField()[0]![0] === 2);
    t.run(60);
    const d1 = t.gad.decoyField()[0]!;
    ok('decoy runs forward ~6 m in 1 s', Math.abs(d1[3]! - 6) < 0.6 && Math.abs(d1[1]!) < 0.3, `z=${d1[3]} x=${d1[1]}`);
    ok('decoy is not the player', Math.abs(t.sim.stateOf(2)!.pos.z) < 0.5);
    ok('decoy stays on the ground', d1[2]! > 0.3 && d1[2]! < 1.5, `y=${d1[2]}`);
    // second decoy replaces the first once usable
    const owner2 = t.gad.use(2, 'decoy'); ok('decoy gadget recharges before reuse', !owner2.ok);
    // wall stops it: perimeter wall at z=60 (decoy moving +z from z=0 for 7 s would reach 42 m, so aim at the angled wall at z=30 instead)
    t.run(60 * 6);
    ok('decoy expires after its duration (pop fx sent)', t.gad.decoyField().length === 0 && t.fx.some((f) => f.t === 'fx' && f.k === 'pop' && f.hit === false));
    t.sim.dispose();
  }
  {
    const t = setup(3);
    t.put(1, -40, 0.1, -40); t.put(2, 40, 0.1, 50); t.put(3, 30, 0.1, -30);
    t.look(2, FWD_Z); t.gad.use(2, 'decoy'); t.run(120);
    const d = t.gad.decoyField()[0]!;
    ok('decoy stops at the perimeter wall instead of passing through', d[3]! < 59.2, `z=${d[3]}`);
    // tagger tags the decoy
    t.put(1, d[1]!, 0.1, d[3]! - 0.5); t.step();
    ok('tagger touching the decoy pops it', t.gad.decoyField().length === 0 && t.fx.some((f) => f.t === 'fx' && f.k === 'pop' && f.hit === true));
    ok('popping a decoy does not capture anybody', !t.round.isCaught(2) && !t.round.isCaught(3));
    t.sim.dispose();
  }

  // ---------- blink ----------
  {
    const t = setup(3);
    t.put(1, -40, 0.1, -40); t.put(2, 20, 0.1, -50); t.put(3, 30, 0.1, 30);
    t.look(2, FWD_Z);
    const before = { ...t.sim.stateOf(2)!.pos };
    const r = t.gad.use(2, 'blink');
    const after = t.sim.stateOf(2)!.pos;
    ok('blink succeeds and moves ~12 m forward', r.ok && Math.abs(after.z - before.z - T.blinkRange) < 0.5 && Math.abs(after.x - before.x) < 0.1, `dz=${(after.z - before.z).toFixed(2)}`);
    ok('blink emits an effect for all clients', t.fx.some((f) => f.t === 'fx' && f.k === 'blink'));
    t.run(30, { 2: [0, 0, FWD_Z, 0, 0] });
    ok('player is standing normally after the blink', Math.abs(t.sim.stateOf(2)!.pos.y - 0.9) < 0.3 && t.sim.stateOf(2)!.grounded);
    t.sim.dispose();
  }
  {
    // stops before a wall
    const t = setup(3);
    t.put(1, -40, 0.1, -40); t.put(3, 30, 0.1, -30);
    t.put(2, 30, 0.1, -20); t.look(2, FWD_Z);       // wall at x=30 spans z -35..-5 ... face the wall at x=30? use the perimeter instead
    t.put(2, 0, 0.1, 53); t.look(2, FWD_Z);         // perimeter wall at z=59.5 (inner face) is 6.5 m ahead
    const wasZ = t.sim.stateOf(2)!.pos.z;
    t.gad.use(2, 'blink');
    const z = t.sim.stateOf(2)!.pos.z;
    ok('blink stops short of a wall and never ends inside it', z > wasZ + 4 && z < 59.5 - 0.35, `z=${z.toFixed(2)}`);
    t.run(30);
    ok('...and the player is not stuck / ejected after settling', Math.abs(t.sim.stateOf(2)!.pos.z - z) < 0.6);
    // wall right in front: refused, no cooldown spent
    t.put(2, 0, 0.1, 58.8); t.look(2, FWD_Z); t.gad.peek(2)!.cd.blink = 0;
    const refused = t.gad.use(2, 'blink');
    ok('blink refused with a wall right in front', !refused.ok);
    ok('a refused blink does not start the cooldown', t.gad.peek(2)!.cd.blink === 0);
    t.sim.dispose();
  }
  {
    // fuzz: random aim, never leaves bounds, never ends below the floor, momentum kept
    const t = setup(3);
    t.put(1, -40, 0.1, -40); t.put(3, 30, 0.1, -50);
    let bad = 0, used = 0, seed = 12345;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    for (let i = 0; i < 400; i++) {
      t.put(2, (rnd() - 0.5) * 100, 0.1 + rnd() * 3, (rnd() - 0.5) * 100);
      t.look(2, (rnd() * 2 - 1) * 3.14, (rnd() - 0.5) * 2.4);
      t.gad.peek(2)!.cd.blink = 0;
      if (!t.gad.use(2, 'blink').ok) continue;
      used++;
      { const st = t.sim.stateOf(2)!; t.run(20, { 2: [0, 0, st.yaw, 0, 0] }); }
      const p = t.sim.stateOf(2)!.pos;
      const b = map.bounds;
      if (p.x < b.min.x - 0.01 || p.x > b.max.x + 0.01 || p.z < b.min.z - 0.01 || p.z > b.max.z + 0.01 || p.y < 0.3 || p.y > b.max.y + 0.01 || !Number.isFinite(p.y)) { bad++; console.log('   bad blink', i, JSON.stringify(p), 'yaw', t.sim.stateOf(2)!.yaw.toFixed(2), 'pitch', t.sim.stateOf(2)!.pitch.toFixed(2)); }
    }
    ok('400 random blinks: always inside the arena, never under the floor', bad === 0 && used > 150, `used ${used}, bad ${bad}`);
    t.sim.dispose();
  }

  // ---------- freeze gun ----------
  {
    const t = setup(3);
    // tagger 10 m ahead (+z) of runner 2, clear line of sight
    t.put(2, 45, 0.1, 40); t.put(1, 45, 0.1, 50); t.put(3, -30, 0.1, -30);
    t.look(2, FWD_Z);
    const r = t.gad.use(2, 'freeze');
    ok('freeze gun fires', r.ok); t.step();
    ok('hit slows the tagger to 35% speed', Math.abs(t.sim.stateOf(1)!.speedMul - T.freeze.slowMul) < 1e-9, String(t.sim.stateOf(1)!.speedMul));
    ok('slow flag is broadcast', (t.gad.flags(1) & VF.SLOWED) !== 0);
    const beam = t.fx.find((f) => f.t === 'fx' && f.k === 'freeze') as Extract<ServerMsg, { t: 'fx' }>;
    ok('beam effect reports a hit and ends near the tagger', beam.hit === true && Math.abs(beam.b[2]! - 50) < 1.2, `end z=${beam.b[2]}`);
    ok('ammo drops 3 -> 2 (status shows it)', t.gad.peek(2)!.ammo === 2 && t.gad.status(2)[14] === 2);
    // distance covered while slowed vs normal
    t.put(1, 0, 0.1, -50); t.sim.stateOf(1)!.pos.y; 
    const startP = { ...t.sim.stateOf(1)!.pos };
    t.run(60, { 1: [0, 1, FWD_Z, 0, BTN.SPRINT] });
    const slowed = dist(startP, t.sim.stateOf(1)!.pos);
    t.run(Math.ceil(GADGETS.freeze.duration * S));
    ok('slow ends after 3.5 s', t.sim.stateOf(1)!.speedMul === 1 && (t.gad.flags(1) & VF.SLOWED) === 0);
    t.put(1, 0, 0.1, -50); t.run(20);
    const sp2 = { ...t.sim.stateOf(1)!.pos };
    t.run(60, { 1: [0, 1, FWD_Z, 0, BTN.SPRINT] });
    const normal = dist(sp2, t.sim.stateOf(1)!.pos);
    ok('slowed tagger covers far less ground than a normal one', slowed < normal * 0.6, `slowed ${slowed.toFixed(1)} m vs normal ${normal.toFixed(1)} m in 1 s`);
    // immunity window: next shot cannot re-slow immediately
    t.put(2, 45, 0.1, 40); t.put(1, 45, 0.1, 50); t.look(2, FWD_Z);
    t.gad.peek(2)!.cd.freeze = 0;
    t.gad.use(2, 'freeze');
    ok('tagger is immune to re-slowing right after a slow (no perma-freeze)', t.sim.stateOf(1)!.speedMul === 1);
    const wasted = t.fx.filter((f) => f.t === 'fx' && f.k === 'freeze').pop() as Extract<ServerMsg, { t: 'fx' }>;
    ok('...and the beam reports no effect', wasted.hit === false);
    t.sim.dispose();
  }
  {
    const t = setup(3);
    t.put(2, 45, 0.1, 40); t.put(1, 45, 0.1, 50); t.put(3, -30, 0.1, -30);
    t.look(2, FWD_Z + 0.35);                                   // aimed ~20 degrees off
    t.gad.use(2, 'freeze');
    ok('a miss does not slow the tagger (but costs ammo)', t.sim.stateOf(1)!.speedMul === 1 && t.gad.peek(2)!.ammo === 2);
    t.gad.peek(2)!.cd.freeze = 0; t.look(2, FWD_Z, 1.0);       // aimed at the sky
    t.gad.use(2, 'freeze');
    ok('shooting into the air misses', t.sim.stateOf(1)!.speedMul === 1);
    t.sim.dispose();
  }
  {
    // cover blocks the beam: crate wall. Training map has pillars; stand a pillar between
    const t = setup(3);
    const px = 22, pz = 0;                                    // pillar at angle 0: (22, 0), 2.5 wide
    t.put(2, px, 0.1, pz - 8); t.put(1, px, 0.1, pz + 8); t.put(3, -30, 0.1, -30);
    t.look(2, FWD_Z);
    t.gad.use(2, 'freeze');
    ok('a pillar between shooter and tagger blocks the beam', t.sim.stateOf(1)!.speedMul === 1);
    // out of range
    const t2 = setup(3);
    t2.put(2, -50, 0.1, -50); t2.put(1, -50, 0.1, 5); t2.put(3, 30, 0.1, 30); t2.look(2, FWD_Z);
    t2.gad.use(2, 'freeze');
    ok('a target beyond 45 m is not hit', t2.sim.stateOf(1)!.speedMul === 1);
    t.sim.dispose(); t2.sim.dispose();
  }
  {
    // ammo runs out
    const t = setup(3);
    t.put(2, 45, 0.1, 40); t.put(1, -45, 0.1, 50); t.put(3, -30, 0.1, -30); t.look(2, FWD_Z);
    let fired = 0;
    for (let i = 0; i < 5; i++) { t.gad.peek(2)!.cd.freeze = 0; if (t.gad.use(2, 'freeze').ok) fired++; }
    ok('Freeze Gun has exactly 3 shots', fired === 3, `fired ${fired}`);
    const e = t.gad.use(2, 'freeze'); t.gad.peek(2)!.cd.freeze = 0;
    const e2 = t.gad.use(2, 'freeze');
    ok('out of ammo is reported', !e2.ok && /ammo/.test((e2 as { why: string }).why), JSON.stringify(e2)); void e;
    t.sim.dispose();
  }
  {
    // slow stacks correctly with boost: 1.5 * 0.35
    const t = setup(3);
    t.put(2, 45, 0.1, 40); t.put(1, 45, 0.1, 50); t.put(3, -30, 0.1, -30); t.look(2, FWD_Z);
    t.gad.use(1, 'boost'); t.gad.use(2, 'freeze'); t.step();
    ok('boost and slow combine multiplicatively', Math.abs(t.sim.stateOf(1)!.speedMul - T.boostMul * T.freeze.slowMul) < 1e-9, String(t.sim.stateOf(1)!.speedMul));
    // eliminated / caught shooters
    t.sim.dispose();
  }

  // ---------- status packet ----------
  {
    const t = setup(3);
    const st = t.gad.status(2);
    ok('status has 3 numbers per gadget (cooldown, active, ammo)', st.length === GADGET_ORDER.length * 3 && st[14] === T.freeze.ammo && st[2] === -1);
    t.gad.use(2, 'boost'); t.step();
    const s2 = t.gad.status(2);
    ok('status reflects cooldown and active time', s2[3]! > 17 && s2[4]! > 3, `${s2[3]} ${s2[4]}`);
    t.sim.dispose();
  }

  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
void ROUND;
