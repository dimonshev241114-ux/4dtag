import { initRapier, ROUND, TICK_RATE, DEFAULT_MAP_ID, GADGET_ORDER, GADGET_TUNING as T, VF, type ClassId, type ServerMsg, CLASSES, sanitizeClasses } from '@4dtag/shared';
import { parseClientMsg } from '../src/validate';
import { GameSim } from '../src/GameSim';
import { Round } from '../src/Round';
import { GadgetSystem } from '../src/Gadgets';

let fails = 0;
const ok = (n: string, c: boolean, i = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${i ? '  ' + i : ''}`); if (!c) fails++; };
const S = TICK_RATE;
const FWD_Z = Math.PI - 0.0001;   // facing +z
const FWD_NZ = 0;                 // facing -z

/** player 1 = tagger, 2.. = runners. */
function setup(cls: Record<number, ClassId> | null, n = 3) {
  const sim = new GameSim(DEFAULT_MAP_ID);
  const ids = Array.from({ length: n }, (_, i) => i + 1);
  ids.forEach((id, i) => sim.addPlayer(id, i));
  const round = new Round(sim, ids, 1, 600, { name: (i) => `P${i}`, notice: () => {} }, 0.05);
  const fx: Extract<ServerMsg, { t: 'fx' }>[] = [];
  const gad = new GadgetSystem(sim, round, (m) => { if (m.t === 'fx') fx.push(m); }, cls ? new Map(Object.entries(cls).map(([k, v]) => [Number(k), v])) : undefined);
  const run = (k: number) => { for (let i = 0; i < k; i++) { sim.tick(); round.tick(); gad.tick(); } };
  const put = (id: number, x: number, y: number, z: number) => sim.teleport(id, { x, y, z });
  const look = (id: number, yaw: number, pitch = 0) => { const s = sim.stateOf(id)!; s.yaw = yaw; s.pitch = pitch; };
  run(10);
  return { sim, round, gad, fx, run, put, look };
}

(async () => {
  await initRapier();

  // ---------- classes ----------
  {
    ok('sanitizeClasses rejects wrong-role / unknown classes', JSON.stringify(sanitizeClasses({ runner: 'hunter', tagger: 'nope' })) === JSON.stringify({ runner: 'scout', tagger: 'hunter' }));
    ok('sanitizeClasses keeps valid picks', JSON.stringify(sanitizeClasses({ runner: 'ghost', tagger: 'stalker' })) === JSON.stringify({ runner: 'ghost', tagger: 'stalker' }));
    ok('every class loadout only holds gadgets its role may use', Object.values(CLASSES).every((c) => c.loadout.every((g) => ['runner', 'tagger'].includes(c.role)) && c.loadout.length >= 3));
    const pm = parseClientMsg(JSON.stringify({ t: 'class', cls: { runner: 'stalker', tagger: 'breacher' } }));
    ok("a 'class' message is accepted and invalid entries fall back to defaults", pm.ok && pm.msg.t === 'class' && pm.msg.cls.runner === 'scout' && pm.msg.cls.tagger === 'breacher');
    ok("a malformed 'class' message is rejected", !parseClientMsg(JSON.stringify({ t: 'class', cls: 5 })).ok);
    const t = setup({ 1: 'hunter', 2: 'scout', 3: 'ghost' });
    ok('Scout may throw a Flashbang', t.gad.use(2, 'flash').ok);
    ok('Scout may NOT use Invisibility (not in loadout)', !t.gad.use(2, 'invis').ok);
    ok('Ghost may use Invisibility', t.gad.use(3, 'invis').ok);
    ok('Ghost may NOT use the Freeze Gun', !t.gad.use(3, 'freeze').ok);
    ok('Hunter may NOT use EMP (Breacher only)', !t.gad.use(1, 'emp').ok);
    ok('Runner can never use EMP', !t.gad.use(2, 'emp').ok);
    ok('Tagger can never use Cryo', !t.gad.use(1, 'cryo').ok);
    const st = t.gad.status(2);
    ok('Scout cooldowns are 15% shorter', Math.abs(st[0 * 3 + 0]! - 0) < 1e-9 && Math.abs(st[5 * 3]! - Math.round(12 * 0.85 * 10) / 10) < 0.11, `flash cd ${st[15]}`);
    ok('status shows grenade ammo in the third slot (flash x2 -> 1 after a throw)', st[17] === T.flash.ammo - 1, String(st[17]));
    const t2 = setup({ 1: 'breacher', 2: 'support', 3: 'scout' });
    ok('Breacher may use EMP', t2.gad.use(1, 'emp').ok);
    ok('Support gets +1 grenade ammo (cryo x3)', t2.gad.peek(2)!.gren.cryo === T.cryo.ammo + 1);
    ok('Support gets +1 freeze ammo', t2.gad.peek(2)!.ammo === T.freeze.ammo + 1);
    ok('Breacher gets +1 EMP', t2.gad.peek(1)!.gren.emp === T.emp.ammo + 1 - 1);
  }

  // ---------- thrown grenade physics ----------
  {
    const t = setup(null);
    t.put(2, 0, 0.1, 0); t.look(2, FWD_NZ, 0.25);
    ok('throwing a flashbang works', t.gad.use(2, 'flash').ok);
    const th = t.fx.find((f) => f.k === 'throw');
    ok('throw fx carries origin and velocity', !!th && th.g === 'flash' && th.by === 2 && Math.hypot(th.b[0]!, th.b[1]!, th.b[2]!) > 15);
    t.run(Math.round(S * 1.2));
    const land = t.fx.find((f) => f.k === 'land');
    ok('it lands somewhere ahead of the thrower, on the floor', !!land && land.a[2]! < -4 && land.a[1]! < 0.6, land ? land.a.map((n) => n.toFixed(1)).join(',') : 'none');
    ok('it has not burst before the fuse is up', !t.fx.some((f) => f.k === 'burst'));
    t.run(Math.round(S * 0.4));
    const b = t.fx.find((f) => f.k === 'burst');
    ok('it bursts when the fuse ends', !!b && b.g === 'flash');
    ok('the burst happens where it landed', !!b && !!land && Math.hypot(b.a[0]! - land.a[0]!, b.a[2]! - land.a[2]!) < 0.01);
    ok('the thrower is not blinded by their own flashbang', !(b?.v ?? []).includes(2));
    ok('cooldown started', t.gad.status(2)[5 * 3]! > 5);
    // ammo
    const a = setup(null);
    a.put(2, 0, 0.1, 0); a.look(2, FWD_NZ, 0.2);
    const r1 = a.gad.use(2, 'flash').ok; a.gad.peek(2)!.cd.flash = 0;
    const r2 = a.gad.use(2, 'flash').ok; a.gad.peek(2)!.cd.flash = 0;
    const r3 = a.gad.use(2, 'flash');
    ok('only 2 flashbangs per round, the third is refused', r1 && r2 && !r3.ok && /no grenades/.test((r3 as { why: string }).why));
    ok('a refused throw does not start a cooldown', a.gad.peek(2)!.cd.flash === 0);
    // blocked throw: wall right in front
    const w = setup(null);
    w.put(2, 0, 0.1, 25.4); w.look(2, FWD_Z, 0.0);   // angled wall at z~30; 4.6 m away: should land before it
    w.gad.use(2, 'smoke'); w.run(Math.round(S * 1.0));
    const lw = w.fx.find((f) => f.k === 'land');
    ok('a grenade thrown at a wall stops at the wall (never passes through)', !!lw && lw.a[2]! < 30, lw ? lw.a.map((n) => n.toFixed(1)).join(',') : 'none');
  }

  // ---------- flashbang ----------
  {
    const t = setup(null);
    t.put(1, 0, 0.1, -10); t.put(2, 30, 0.1, 30); t.put(3, 40, 0.1, 40);
    t.look(1, FWD_Z, 0);                     // tagger looks +z, straight at the grenade
    t.gad.spawnLanded(2, 'flash', 0, 1.0, -4, 1);
    t.run(2);
    const b1 = t.fx.find((f) => f.k === 'burst')!;
    const i1 = b1.v!.indexOf(1);
    const facing = i1 >= 0 ? b1.v![i1 + 1]! : 0;
    ok('a flashbang blinds a player looking at it', i1 >= 0 && facing > 1.5, String(facing));
    ok('the flashed player is slowed while blind', t.sim.stateOf(1)!.speedMul < 0.99, String(t.sim.stateOf(1)!.speedMul));
    t.run(Math.round(S * (facing + 0.5)));
    ok('the slow wears off after the blind time', Math.abs(t.sim.stateOf(1)!.speedMul - 1) < 1e-6);
    const t2 = setup(null);
    t2.put(1, 0, 0.1, -10); t2.put(2, 30, 0.1, 30); t2.put(3, 40, 0.1, 40);
    t2.look(1, FWD_NZ, 0);                   // looking away
    t2.gad.spawnLanded(2, 'flash', 0, 1.0, -4, 1); t2.run(2);
    const b2 = t2.fx.find((f) => f.k === 'burst')!;
    const away = b2.v!.indexOf(1) >= 0 ? b2.v![b2.v!.indexOf(1) + 1]! : 0;
    ok('looking away shortens the blindness a lot', away < facing * 0.6, `${away} vs ${facing}`);
    const t3 = setup(null);
    t3.put(1, 0, 0.1, 34); t3.put(2, 30, 0.1, 30); t3.put(3, 40, 0.1, 40); t3.look(1, FWD_NZ, 0);
    t3.gad.spawnLanded(2, 'flash', 0, 1.0, 26, 1); t3.run(2);
    ok('a wall between the flash and your eyes protects you', !t3.fx.find((f) => f.k === 'burst')!.v!.includes(1));
    const t4 = setup(null);
    t4.put(1, 0, 0.1, -30); t4.put(2, 30, 0.1, 30); t4.put(3, 40, 0.1, 40); t4.look(1, FWD_Z, 0);
    t4.gad.spawnLanded(2, 'flash', 0, 1.0, 0, 1); t4.run(2);
    ok('far away players are not affected', !t4.fx.find((f) => f.k === 'burst')!.v!.includes(1));
  }

  // ---------- smoke ----------
  {
    const t = setup(null, 4);
    t.put(2, 1, 0.1, 0); t.put(3, 0, 0.1, 40); t.put(4, 50, 0.1, 50); t.put(1, 0, 0.1, 12);
    t.gad.spawnLanded(2, 'smoke', 0, 1.0, 0, 1); t.run(3);
    ok('smoke burst announced with radius and duration', t.fx.some((f) => f.k === 'burst' && f.g === 'smoke' && f.b[0] === T.smoke.radius && f.b[1] === 10));
    ok('a runner inside smoke is hidden from a tagger 12 m away', !t.gad.canSee(1, 2));
    ok('...and the runner inside cannot see the tagger either', !t.gad.canSee(2, 1));
    ok('a runner outside smoke is still visible', t.gad.canSee(1, 3));
    t.put(1, 0, 0.1, 2.5);
    ok('up close (within 3 m) the smoke does not hide you', t.gad.canSee(1, 2));
    t.put(1, 0, 0.1, 12);
    t.run(Math.round(S * 10.5));
    ok('the smoke disappears after 10 s', t.gad.canSee(1, 2));
  }

  // ---------- EMP ----------
  {
    const t = setup({ 1: 'breacher', 2: 'ghost', 3: 'ghost' });
    t.put(1, 0, 0.1, -10); t.put(2, 0, 0.1, -4); t.put(3, 40, 0.1, 40);
    t.gad.use(2, 'invis'); t.gad.use(2, 'boost'); t.gad.use(2, 'decoy'); t.gad.use(3, 'invis'); t.run(2);
    ok('runner is invisible and boosted before the EMP', !!(t.gad.flags(2) & VF.INVIS) && !!(t.gad.flags(2) & VF.BOOST));
    t.gad.spawnLanded(1, 'emp', 0, 1.0, -4, 1); t.run(2);
    const b = t.fx.find((f) => f.k === 'burst' && f.g === 'emp')!;
    ok('EMP lists the runner it hit and not the far one', b.v!.includes(2) && !b.v!.includes(3));
    ok('EMP cancels invisibility and boost', !(t.gad.flags(2) & VF.INVIS) && !(t.gad.flags(2) & VF.BOOST));
    ok('EMP removes their decoy', t.gad.decoyField().length === 0);
    ok('EMP jams all their cooldowns for >= 8 s', GADGET_ORDER.every((g) => t.gad.peek(2)!.cd[g] >= Math.round(T.emp.cooldownPenalty * S) - 3));
    ok('a runner outside the radius keeps their invisibility', !!(t.gad.flags(3) & VF.INVIS));
  }

  // ---------- cryo ----------
  {
    const t = setup(null);
    t.put(1, 0, 0.1, 0); t.put(2, 40, 0.1, 0); t.put(3, 40, 0.1, 40);
    t.gad.spawnLanded(2, 'cryo', 0, 0.2, 0, 1); t.run(3);
    ok('the tagger inside the cryo field is slowed to half', Math.abs(t.sim.stateOf(1)!.speedMul - T.cryo.slowMul) < 1e-6, String(t.sim.stateOf(1)!.speedMul));
    ok('and shown as slowed to everyone', !!(t.gad.flags(1) & VF.SLOWED));
    ok('runners are not slowed by their own team’s cryo', t.sim.stateOf(3)!.speedMul === 1);
    t.put(1, 20, 0.1, 0); t.run(2);
    ok('leaving the field restores speed', t.sim.stateOf(1)!.speedMul === 1);
    t.put(1, 0, 0.1, 0); t.run(Math.round(S * 6.5));
    ok('the field expires after 6 s', t.sim.stateOf(1)!.speedMul === 1);
  }

  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})();
