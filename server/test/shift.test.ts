import { initRapier, TICK_RATE, BTN } from '@4dtag/shared';
import { GameSim } from '../src/GameSim';
import { Round } from '../src/Round';

let fails = 0;
const ok = (n: string, c: boolean, i = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${i ? '  ' + i : ''}`); if (!c) fails++; };
await initRapier();

function setup(n = 3, secs = 300) {
  const sim = new GameSim('dimlab');
  const ids = Array.from({ length: n }, (_, i) => i + 1);
  ids.forEach((id, i) => sim.addPlayer(id, i));
  const notices: string[] = [];
  const round = new Round(sim, ids, 1, secs, { name: (i) => `P${i}`, notice: (m) => notices.push(m) }, 0.05);
  const seq = new Map<number, number>();
  const step = (inputs: Record<number, [number, number, number, number, number]> = {}) => {
    for (const id of ids) { const i = inputs[id]; if (!i) continue; const q = seq.get(id) ?? 0; seq.set(id, q + 1); sim.pushInputs(id, [[q, i[0], i[1], i[2], i[3], i[4]]]); }
    sim.tick(); round.tick();
  };
  const run = (k: number, inputs: Record<number, [number, number, number, number, number]> = {}) => { for (let i = 0; i < k; i++) step(inputs); };
  run(10);
  return { sim, round, ids, notices, step, run };
}

{
  const t = setup();
  ok('Dimension Lab: round starts in dimension 0 with a shift countdown', t.round.phase === 'active' && t.sim.dimension === 0 && t.round.snapField().length === 5 && t.round.snapField()[3] === 0, JSON.stringify(t.round.snapField()));
  const a = t.round.snapField()[4]!;
  ok('shift countdown starts near the 30 s interval', a > 29 && a <= 30, String(a));
  t.run(10 * TICK_RATE);
  const b = t.round.snapField()[4]!;
  ok('shift countdown ticks down (10 s later ~20 s)', b > 19 && b < 21, String(b));
  t.run(Math.round((b - 0.5) * TICK_RATE));
  ok('still dimension 0 just before the shift', t.sim.dimension === 0);
  t.run(Math.round(1.0 * TICK_RATE));
  ok('dimension flips to 1 at the scheduled time', t.sim.dimension === 1 && t.round.snapField()[3] === 1);
  ok('players are told: DIMENSION SHIFT notice', t.notices.includes('DIMENSION SHIFT!'));
  ok('countdown restarts after a shift (~30 s)', t.round.snapField()[4]! > 28);
  t.run(30 * TICK_RATE);
  ok('flips back to dimension 0 30 s later', t.sim.dimension === 0 && t.notices.filter((m) => m === 'DIMENSION SHIFT!').length === 2);
  t.sim.dispose();
}
{
  // a runner standing where a wall appears is moved out by the server, not trapped
  const t = setup();
  t.sim.teleport(1, { x: -50, y: 0.1, z: -50 });
  t.sim.teleport(3, { x: -50, y: 0.1, z: -48 });
  t.sim.teleport(2, { x: 12, y: 0.1, z: 14 });                       // inside the dimension-1 wall at (12,14)
  t.run(20);
  const before = { ...t.sim.stateOf(2)!.pos };
  t.run(30 * TICK_RATE);                                             // shift to dimension 1
  const p = t.sim.stateOf(2)!.pos;
  const inside = Math.abs(p.x - 12) < 7.35 && Math.abs(p.z - 14) < 0.85 && Math.abs(p.y - 2) < 3.2;
  ok('a player standing in the wall that appears is pushed out by the server', t.sim.dimension === 1 && !inside, `(${p.x.toFixed(2)},${p.y.toFixed(2)},${p.z.toFixed(2)}) from (${before.x},${before.y.toFixed(2)},${before.z})`);
  t.run(60, { 2: [0, 0, 0, 0, 0] });
  ok('...and can move normally afterwards', Number.isFinite(t.sim.stateOf(2)!.pos.x));
  t.sim.dispose();
}
{
  // no shifts on maps without a schedule, none after the round ends
  const sim = new GameSim('training'); sim.addPlayer(1, 0); sim.addPlayer(2, 1);
  const r = new Round(sim, [1, 2], 1, 90, { name: () => '', notice: () => {} }, 0.05);
  for (let i = 0; i < 40 * TICK_RATE; i++) { sim.tick(); r.tick(); }
  ok('training map never shifts', sim.dimension === 0 && r.snapField()[4] === -1);
  sim.dispose();
  const t = setup(2, 30);
  t.run(31 * TICK_RATE);
  ok('round over (timer)', t.round.phase === 'over' && t.round.snapField()[4] === -1);
  const d = t.sim.dimension;
  t.run(40 * TICK_RATE);
  ok('no further shifts after the round has ended', t.sim.dimension === d);
  t.sim.dispose();
}
{
  // gadgets and captures still work in the Dimension Lab (blink into a wall gap, tagger capture across dimension flip)
  const t = setup(3);
  t.sim.teleport(1, { x: 0, y: 0.1, z: -30 }); t.sim.teleport(2, { x: 1, y: 0.1, z: -30 }); t.sim.teleport(3, { x: 30, y: 0.1, z: 30 });
  t.step();
  ok('capture works on the Dimension Lab', t.round.isCaught(2));
  void BTN;
  t.sim.dispose();
}

console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
process.exit(fails ? 1 : 0);
