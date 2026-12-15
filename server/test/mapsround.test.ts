import { initRapier, TICK_RATE, MAPS } from '@4dtag/shared';
import { GameSim } from '../src/GameSim';
import { Round } from '../src/Round';

let fails = 0;
const ok = (n: string, c: boolean, i = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${i ? '  ' + i : ''}`); if (!c) fails++; };
await initRapier();

for (const id of Object.keys(MAPS)) {
  const sim = new GameSim(id);
  const ids = [1, 2, 3];
  ids.forEach((p, i) => sim.addPlayer(p, i));
  const notices: string[] = [];
  const round = new Round(sim, ids, 1, 120, { name: (i) => `P${i}`, notice: (m) => notices.push(m) }, 0.05);
  for (let i = 0; i < 6 * TICK_RATE; i++) { sim.tick(); round.tick(); }
  const sp = ids.map((p) => sim.stateOf(p)!.pos);
  const settled = sp.every((p) => Number.isFinite(p.y) && p.y > -1);
  ok(`${id}: round starts and players settle on the ground`, round.phase === 'active' && settled, sp.map((p) => `(${p.x.toFixed(0)},${p.y.toFixed(1)},${p.z.toFixed(0)})`).join(' '));
  const map = MAPS[id]!;
  // capture: put runner 2 next to the tagger at the tagger spawn
  const t = sim.stateOf(1)!.pos;
  sim.teleport(2, { x: t.x + 0.6, y: t.y, z: t.z + 0.4 });
  for (let i = 0; i < 6; i++) { sim.tick(); round.tick(); }
  ok(`${id}: tagger captures a runner and sends them to the prison`, round.isCaught(2));
  for (let i = 0; i < 30; i++) { sim.tick(); round.tick(); }
  const c = sim.stateOf(2)!.pos, cells = map.prison.cells;
  ok(`${id}: captured runner lands inside the cage`, cells.some((cell) => Math.hypot(cell.x - c.x, cell.z - c.z) < 3.2 && Math.abs(cell.y - c.y) < 1.2), `(${c.x.toFixed(1)},${c.y.toFixed(1)},${c.z.toFixed(1)})`);
  // rescue: a free runner stands on the switch for 2 s
  sim.teleport(3, { x: map.prison.switchPos.x, y: map.prison.switchPos.y + 0.1, z: map.prison.switchPos.z });
  for (let i = 0; i < 3 * TICK_RATE; i++) { sim.tick(); round.tick(); }
  ok(`${id}: standing on the switch frees the prisoner`, !round.isCaught(2));
  sim.dispose();
}
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
process.exit(fails ? 1 : 0);
