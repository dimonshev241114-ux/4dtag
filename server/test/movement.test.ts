import { initRapier, PhysicsWorld, stepPlayer, newPlayerState, TRAINING_MAP, BTN, DT, type InputCmd, type PlayerState } from '@4dtag/shared';

let fails = 0;
const ok = (name: string, cond: boolean, info = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name} ${info}`); if (!cond) fails++; };

await initRapier();
function make(x: number, z: number) {
  const phys = new PhysicsWorld(TRAINING_MAP);
  const s = newPlayerState({ x, y: 0.05, z });
  const pb = phys.addPlayer(s.pos);
  let seq = 0;
  const run = (n: number, c: Partial<InputCmd>) => { for (let i = 0; i < n; i++) stepPlayer(s, { seq: seq++, moveX: 0, moveZ: 0, yaw: 0, pitch: 0, buttons: 0, ...c }, pb, phys); };
  return { s, run, phys };
}
const feet = (s: PlayerState) => s.pos.y - 0.9;

{ const { s, run } = make(0, 0); run(120, {});
  ok('lands and rests on floor', s.grounded && Math.abs(feet(s)) < 0.05, `feetY=${feet(s).toFixed(3)}`); }

{ const { s, run } = make(0, 0); run(30, {}); const z0 = s.pos.z; run(60, { moveZ: 1 });
  const sp = Math.hypot(s.vel.x, s.vel.z);
  ok('walk forward (-Z) at ~walkSpeed', s.pos.z < z0 - 3 && Math.abs(sp - 6) < 0.3, `dz=${(s.pos.z - z0).toFixed(2)} speed=${sp.toFixed(2)}`); }

{ const { s, run } = make(0, 0); run(30, {}); run(90, { moveZ: 1, buttons: BTN.SPRINT });
  ok('sprint reaches ~9.5 m/s', Math.abs(Math.hypot(s.vel.x, s.vel.z) - 9.5) < 0.4, `speed=${Math.hypot(s.vel.x, s.vel.z).toFixed(2)}`); }

{ const { s, run } = make(0, 0); run(30, {}); let maxY = 0;
  for (let i = 0; i < 90; i++) { run(1, { buttons: i === 0 ? BTN.JUMP : 0 }); maxY = Math.max(maxY, feet(s)); }
  ok('jump apex ~1.4 m and lands', maxY > 1.2 && maxY < 1.6 && s.grounded, `apex=${maxY.toFixed(2)}`); }

{ const { s, run } = make(-10, -8); run(30, {}); let peak = 0;
  for (let i = 0; i < 120; i++) { run(1, { moveZ: 1 }); peak = Math.max(peak, feet(s)); } // 120 ticks = ~12 m: up the 8 m staircase
  ok('autostep climbs 0.3 m stairs to the top (3.0 m)', peak > 2.9, `peakFeetY=${peak.toFixed(2)}`); }

{ const { s, run } = make(-55, 0); run(30, {}); run(240, { moveZ: 1, yaw: Math.PI / 2 }); // yaw +90° faces -X, into west wall
  ok('blocked by perimeter wall', s.pos.x > -59.6 && s.pos.x < -59, `x=${s.pos.x.toFixed(2)}`); }

{ const { s, run } = make(0, 0); run(60, { moveX: 1, moveZ: 1, buttons: BTN.SPRINT });
  ok('diagonal movement is not faster', Math.hypot(s.vel.x, s.vel.z) <= 9.6, `speed=${Math.hypot(s.vel.x, s.vel.z).toFixed(2)}`); }

{ const { s, run } = make(28, 12 ); run(5, {});
  const a = make(0, 0); const b = make(0, 0); a.run(200, { moveZ: 1, moveX: 0.3, yaw: 0.7, buttons: BTN.SPRINT });
  b.run(200, { moveZ: 1, moveX: 0.3, yaw: 0.7, buttons: BTN.SPRINT });
  ok('simulation is deterministic', a.s.pos.x === b.s.pos.x && a.s.pos.z === b.s.pos.z, `${a.s.pos.x.toFixed(5)}`); }

{ const { s, run } = make(0, 0); run(30, {}); const t0 = performance.now(); run(6000, { moveZ: 1, moveX: 0.5, yaw: 1 });
  const ms = (performance.now() - t0) / 6000;
  ok('sim cost per tick is small', ms < 0.5, `${ms.toFixed(3)} ms/tick`); }

console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED'); process.exit(fails ? 1 : 0);
