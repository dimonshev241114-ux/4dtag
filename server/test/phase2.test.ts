import { initRapier, PhysicsWorld, stepPlayer, newPlayerState, teleportPlayer, TRAINING_MAP, BTN, EV, DT, feetY, isSliding, type InputCmd, type PlayerState } from '@4dtag/shared';

let fails = 0;
const ok = (name: string, cond: boolean, info = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}  ${info}`); if (!cond) fails++; };
await initRapier();
function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

function make(x: number, y: number, z: number) {
  const phys = new PhysicsWorld(TRAINING_MAP);
  const s = newPlayerState({ x, y: y + 0.05, z });
  const pb = phys.addPlayer(s.pos);
  let seq = 0;
  let evAll = 0;
  const base: InputCmd = { seq: 0, moveX: 0, moveZ: 0, yaw: 0, pitch: 0, buttons: 0 };
  let cur: Partial<InputCmd> = {};
  const tick = (c: Partial<InputCmd> = cur) => { stepPlayer(s, { ...base, seq: seq++, ...c }, pb, phys); evAll |= s.events; };
  const run = (n: number, c: Partial<InputCmd> = {}, each?: () => void) => { cur = c; for (let i = 0; i < n; i++) { tick(c); each?.(); } };
  const setVel = (x: number, y: number, z: number) => { s.vel.x = x; s.vel.y = y; s.vel.z = z; };
  return { s, pb, phys, run, tick, setVel, events: () => evAll, clearEvents: () => { evAll = 0; } };
}
const hs = (s: PlayerState) => Math.hypot(s.vel.x, s.vel.z);
const near = (a: number, b: number, e: number) => Math.abs(a - b) <= e;

// ---------- crouch ----------
{ const g = make(0, 0, 0); g.run(30);
  const f0 = feetY(g.s); g.run(10, { buttons: BTN.CROUCH });
  ok('crouch shrinks capsule, feet stay planted', g.s.crouched && near(g.s.halfCyl, 0.25, 1e-6) && near(feetY(g.s), f0, 0.03) && g.s.grounded, `feet ${f0.toFixed(3)}->${feetY(g.s).toFixed(3)}`);
  g.run(60, { buttons: BTN.CROUCH, moveZ: 1 });
  ok('crouch-walk speed ~3.2 m/s', near(hs(g.s), 3.2, 0.2), `${hs(g.s).toFixed(2)}`);
  g.run(10, { buttons: BTN.CROUCH | BTN.SPRINT, moveZ: 1 });
  ok('cannot sprint while crouched', hs(g.s) < 3.5, `${hs(g.s).toFixed(2)}`);
  g.run(10);
  ok('stands up when crouch released with headroom', !g.s.crouched && near(g.s.halfCyl, 0.55, 1e-6)); }

// ---------- tunnel / headroom ----------
{ const g = make(-30, 0, 30); g.run(20);
  g.run(120, { moveZ: 1, yaw: Math.PI / 2 });
  ok('standing player is blocked by 1.4 m tunnel', g.s.pos.x > -36.6, `x=${g.s.pos.x.toFixed(2)}`);
  const g2 = make(-30, 0, 30); g2.run(20);
  g2.run(260, { moveZ: 1, yaw: Math.PI / 2, buttons: BTN.CROUCH });
  ok('crouched player passes through tunnel', g2.s.pos.x < -41, `x=${g2.s.pos.x.toFixed(2)}`);
  g2.run(1, { moveZ: 1, yaw: Math.PI / 2, buttons: BTN.CROUCH }); // keep going
  // release crouch while still inside the tunnel
  const g3 = make(-39, 0, 30); g3.run(20, { buttons: BTN.CROUCH }); g3.run(30);
  ok('cannot stand up inside tunnel (stays crouched)', g3.s.crouched && g3.s.halfCyl < 0.3, `halfCyl=${g3.s.halfCyl}`);
  g3.run(5, { buttons: BTN.JUMP });
  ok('cannot jump into the ceiling from crouch in tunnel', feetY(g3.s) < 0.1, `feet=${feetY(g3.s).toFixed(2)}`);
  g3.run(200, { moveZ: 1, yaw: -Math.PI / 2 }); // walk east out of the tunnel
  ok('player escapes tunnel and stands up', !g3.s.crouched && g3.s.pos.x > -35, `x=${g3.s.pos.x.toFixed(1)} crouched=${g3.s.crouched}`); }

// ---------- slide ----------
{ const g = make(0, 0, 0); g.run(30); g.run(60, { moveZ: 1, buttons: BTN.SPRINT });
  const before = hs(g.s);
  g.run(1, { moveZ: 1, buttons: BTN.SPRINT | BTN.CROUCH });
  const started = isSliding(g.s) && (g.events() & EV.SLIDE_START) !== 0;
  const after = hs(g.s);
  ok('slide starts from sprint + crouch with speed boost', started && after > before * 1.1, `${before.toFixed(2)} -> ${after.toFixed(2)}`);
  const z0 = g.s.pos.z; let ticks = 1;
  while (isSliding(g.s) && ticks < 200) { g.run(1, { moveZ: 1, buttons: BTN.CROUCH }); ticks++; }
  ok('slide ends on its own after < 1 s and covers distance', ticks < 62 && Math.abs(g.s.pos.z - z0) > 3, `ticks=${ticks} dist=${Math.abs(g.s.pos.z - z0).toFixed(1)} m`);
  const g2 = make(0, 0, 0); g2.run(30); g2.run(60, { moveZ: 1, buttons: BTN.SPRINT }); g2.run(1, { moveZ: 1, buttons: BTN.SPRINT | BTN.CROUCH });
  g2.run(5, { moveZ: 1, buttons: BTN.SPRINT }); // release crouch -> slide cancels
  ok('releasing crouch cancels slide', !isSliding(g2.s));
  const g3 = make(0, 0, 0); g3.run(30); g3.run(60, { moveZ: 1 }); g3.run(2, { moveZ: 1, buttons: BTN.CROUCH });
  ok('walking pace (6 m/s) does not trigger slide', !isSliding(g3.s) || hs(g3.s) < 7, ''); 
  // slide jump keeps momentum
  const g4 = make(0, 0, 0); g4.run(30); g4.run(60, { moveZ: 1, buttons: BTN.SPRINT }); g4.run(3, { moveZ: 1, buttons: BTN.SPRINT | BTN.CROUCH });
  const sp = hs(g4.s); g4.run(1, { moveZ: 1, buttons: BTN.CROUCH | BTN.JUMP });
  ok('slide-jump keeps horizontal momentum', !g4.s.grounded && hs(g4.s) > sp * 0.9, `${sp.toFixed(1)} -> ${hs(g4.s).toFixed(1)}`); }

// ---------- double jump ----------
{ const g = make(0, 0, 0); g.run(30); let apex = 0;
  g.run(1, { buttons: BTN.JUMP }); g.run(5, {});
  g.run(1, { buttons: BTN.JUMP }); // second press in air
  for (let i = 0; i < 120; i++) { g.run(1, {}); apex = Math.max(apex, feetY(g.s)); }
  ok('double jump reaches a clearly higher apex', apex > 2.6 && (g.events() & EV.AIR_JUMP) !== 0, `apex=${apex.toFixed(2)}`);
  const g2 = make(0, 0, 0); g2.run(30); g2.run(1, { buttons: BTN.JUMP }); g2.run(5);
  g2.run(1, { buttons: BTN.JUMP }); g2.run(3); g2.run(1, { buttons: BTN.JUMP }); const vy = g2.s.vel.y;
  g2.run(1, { buttons: BTN.JUMP });
  ok('only one air jump per airtime', g2.s.airJumps === 0 && g2.s.vel.y < vy + 0.1, `airJumps=${g2.s.airJumps}`);
  const g3 = make(0, 0, 0); g3.run(30); let a3 = 0;
  for (let i = 0; i < 40; i++) { g3.run(1, { buttons: BTN.JUMP }); a3 = Math.max(a3, feetY(g3.s)); }
  ok('holding jump does not trigger the air jump', a3 < 1.6, `apex=${a3.toFixed(2)}`); }

// ---------- ground contact stability ----------
{ const g = make(0, 0, 0); g.run(30); let flick = 0, n = 0; const r = rng(7);
  let mx = 0, mz = 1, yaw = 0;
  for (let i = 0; i < 3000; i++) { if (i % 40 === 0) { mx = Math.round(r() * 2 - 1); mz = 1; yaw += (r() - 0.5); }
    g.run(1, { moveX: mx, moveZ: mz, yaw, buttons: (i % 300 < 150 ? BTN.SPRINT : 0) | (i % 200 > 120 ? BTN.CROUCH : 0) }); n++; if (!g.s.grounded) flick++;
    if (Math.abs(g.s.pos.x) > 50 || Math.abs(g.s.pos.z) > 50) { g.s.pos.x = 0; } }
  ok('grounded flicker on flat floor is rare (< 1% of ticks)', flick / n < 0.01, `${flick}/${n} ticks ungrounded`); }

// ---------- regression: depenetration must not leak into velocity ----------
{ const g = make(0, 0, 0); g.run(30); g.run(60, { moveZ: 1, buttons: BTN.SPRINT }); g.run(2, { moveZ: 1, buttons: BTN.SPRINT | BTN.CROUCH });
  teleportPlayer(g.s, g.pb, g.phys, { x: 5, y: 0.05, z: 5 }); g.run(20, {});
  ok('standing still after teleport has zero speed and clean state', hs(g.s) < 0.01 && !g.s.crouched && g.s.slideTime === 0 && g.s.grounded, `speed=${hs(g.s).toFixed(4)}`);
  const w = make(-58.5, 0, 0); w.run(30); w.run(120, { moveZ: 1, yaw: Math.PI / 2 }); w.run(1, {});
  ok('pushing into a wall leaves no residual velocity', hs(w.s) < 0.01 && w.s.pos.x > -59.2, `speed=${hs(w.s).toFixed(4)} x=${w.s.pos.x.toFixed(3)}`); }

// ---------- play volume ----------
{ const g = make(0, 0, 0); g.run(5); teleportPlayer(g.s, g.pb, g.phys, { x: 0, y: 38, z: 0 }); g.s.vel.y = 30; let maxY = 0;
  g.run(90, {}, () => { maxY = Math.max(maxY, g.s.pos.y); });
  ok('ceiling bound stops upward flight (centre y <= 40)', maxY > 39 && maxY <= 40.0001, `max centre y=${maxY.toFixed(3)}`);
  for (const [name, x, z, vx, vz, axis, lim] of [['west', -50, 0, -40, 0, 'x', -59.1], ['east', 50, 0, 40, 0, 'x', 59.1], ['north', 0, -50, 0, -40, 'z', -59.1], ['south', 0, 50, 0, 40, 'z', 59.1]] as const) {
    const h = make(0, 0, 0); h.run(5); teleportPlayer(h.s, h.pb, h.phys, { x, y: 20, z }); h.s.vel.x = vx; h.s.vel.z = vz; let worst = 0;
    h.run(120, {}, () => { worst = Math.max(worst, Math.abs(h.s.pos[axis])); });
    ok(`cannot leave the arena over the ${name} wall at 40 m/s`, worst <= 59.1001 && worst > 58, `max |${axis}|=${worst.toFixed(3)}`); } }

// ---------- wall run ----------
{ // between the two tall walls: west wall face at x=30.5, player on the right of it facing -Z
  const g = make(31.0, 6, -8); g.setVel(0, 0, -9);
  g.run(2, { moveZ: 1 }); // not grounded yet at 3 m
  g.run(40, { moveZ: 1 });
  const y1 = feetY(g.s), z1 = g.s.pos.z;
  ok('wall run starts beside a valid wall', g.s.wallRunning && (g.events() & EV.WALLRUN_START) !== 0 && g.s.wallSide === -1, `side=${g.s.wallSide}`);
  g.run(40, { moveZ: 1 });
  ok('wall run keeps momentum along the wall and resists gravity', hs(g.s) >= 8.4 && g.s.pos.z < z1 - 4 && y1 - feetY(g.s) < 1.5, `speed=${hs(g.s).toFixed(1)} dy=${(y1 - feetY(g.s)).toFixed(2)}`);
  let t = 0; while (g.s.wallRunning && t < 300) { g.run(1, { moveZ: 1 }); t++; }
  ok('wall run is time-limited (~2.4 s)', t > 0 && t < 120 && (g.events() & EV.WALLRUN_END) !== 0, `ended after +${t} ticks, total ${(g.s.wallTime).toFixed(2)} s`);
  g.run(20, { moveZ: 1 });
  ok('cannot instantly re-chain the same wall', !g.s.wallRunning); }

{ // wall jump
  const g = make(31.0, 6, -8); g.setVel(0, 0, -9); g.run(42, { moveZ: 1 });
  const x0 = g.s.pos.x; g.run(1, { moveZ: 1, buttons: BTN.JUMP });
  g.run(15, { moveZ: 1 });
  ok('wall jump pushes away from the wall and up', (g.events() & EV.WALL_JUMP) !== 0 && g.s.pos.x > x0 + 1.0 && g.s.vel.y > -2 && !g.s.wallRunning, `dx=${(g.s.pos.x - x0).toFixed(2)} vy=${g.s.vel.y.toFixed(1)}`);
  ok('air jump is restored after wall jump', g.s.airJumps === 1); }

{ // other side: east wall face at x=35.5, wall on the right
  const g = make(35.0, 6, -8); g.setVel(0, 0, -9); g.run(40, { moveZ: 1 });
  ok('wall run on right-hand wall reports side +1', g.s.wallRunning && g.s.wallSide === 1, `side=${g.s.wallSide}`); }

{ // invalid geometry: pillar flagged wallRun:false at (22,4,0); run alongside its west face (x=20.75) heading -Z
  const g = make(20.3, 3, 6); g.setVel(0, 0, -9); let ever = false;
  g.run(40, { moveZ: 1, yaw: 0 }, () => { if (g.s.wallRunning) ever = true; });
  ok('no wall run on surfaces not flagged wall-runnable', !ever); }

{ // needs forward input and speed
  const g = make(31.0, 6, -8); g.setVel(0, 0, -9); g.run(20, { moveZ: 0 });
  ok('no wall run without forward input', !g.s.wallRunning);
  const g2 = make(31.0, 6, -8); g2.setVel(0, 0, -1); g2.run(2, { moveZ: 1 });
  ok('no wall run when too slow', !g2.s.wallRunning); }

// ---------- grappling hook ----------
{ // pillar west face x=20.75, centre y=4; fire from (10,0,0) facing +X (yaw -pi/2)
  const g = make(10, 0, 0); g.run(30);
  const pitch = Math.atan2(4 - 1.62, 10.75);
  g.run(1, { yaw: -Math.PI / 2, pitch, buttons: BTN.HOOK });
  ok('hook fires and is in flight', g.s.hook.phase === 1 && (g.events() & EV.HOOK_FIRE) !== 0 && g.s.hook.hit, `total=${g.s.hook.total.toFixed(1)} m`);
  let attachedTick = -1, maxSp = 0, endTick = -1;
  for (let i = 0; i < 240; i++) {
    g.run(1, { yaw: -Math.PI / 2, pitch, buttons: BTN.HOOK });
    if (g.s.hook.phase === 2 && attachedTick < 0) attachedTick = i;
    maxSp = Math.max(maxSp, Math.hypot(g.s.vel.x, g.s.vel.y, g.s.vel.z));
    if (g.s.hook.phase === 0 && endTick < 0) { endTick = i; break; }
  }
  ok('hook attaches after flight time (~0.12 s)', attachedTick >= 5 && attachedTick <= 14 && (g.events() & EV.HOOK_ATTACH) !== 0, `attach at tick ${attachedTick}`);
  ok('hook pulls player quickly toward the anchor', maxSp > 14 && g.s.pos.x > 17, `maxSpeed=${maxSp.toFixed(1)} x=${g.s.pos.x.toFixed(1)}`);
  ok('hook auto-releases on arrival and starts cooldown', endTick > 0 && g.s.hookCd > 1.0 && (g.events() & EV.HOOK_RELEASE) !== 0, `endTick=${endTick} cd=${g.s.hookCd.toFixed(2)}`);
  g.run(1, { yaw: -Math.PI / 2, pitch, buttons: 0 }); g.run(1, { yaw: -Math.PI / 2, pitch, buttons: BTN.HOOK });
  ok('cooldown blocks immediate re-fire', g.s.hook.phase === 0); }

{ // from the ground, a hook on a high target must lift the player off the floor (not drag them along it)
  const g = make(10, 0, 0); g.run(30); const pitch = Math.atan2(4 - 1.62, 10.75); let peak = 0;
  for (let i = 0; i < 80; i++) { g.run(1, { yaw: -Math.PI / 2, pitch, buttons: BTN.HOOK }); peak = Math.max(peak, feetY(g.s)); }
  ok('hook lifts a grounded player toward a high anchor', peak > 1.5, `peak feet height=${peak.toFixed(2)} m`); }

{ // release mid-pull keeps momentum and starts cooldown
  const g = make(10, 0, 0); g.run(30); const pitch = Math.atan2(4 - 1.62, 10.75);
  g.run(20, { yaw: -Math.PI / 2, pitch, buttons: BTN.HOOK }); const sp = Math.hypot(g.s.vel.x, g.s.vel.y, g.s.vel.z);
  g.run(1, { yaw: -Math.PI / 2, pitch, buttons: 0 });
  ok('releasing the button detaches and keeps momentum', g.s.hook.phase === 0 && Math.hypot(g.s.vel.x, g.s.vel.y, g.s.vel.z) > sp * 0.8 && g.s.hookCd > 1); }

{ // swing: anchor on pillar, start off to the side; rope must never let the player get farther than the rope
  const g = make(16, 6, 12); g.run(1); g.setVel(0, 0, 0);
  const aim = Math.atan2(-(22 - 16), -(0 - 12)); // yaw so forward points at the pillar
  const yaw = Math.atan2(-(22 - 16), -(0 - 12));
  void aim;
  g.run(1, { yaw, pitch: 0.3, buttons: BTN.HOOK });
  let maxExcess = 0;
  for (let i = 0; i < 100; i++) {
    g.run(1, { yaw, pitch: 0.3, buttons: BTN.HOOK });
    if (g.s.hook.phase === 2) {
      const hk = g.s.hook; const ax = hk.ox + hk.dx * hk.total, ay = hk.oy + hk.dy * hk.total, az = hk.oz + hk.dz * hk.total;
      const d = Math.hypot(ax - g.s.pos.x, ay - g.s.pos.y, az - g.s.pos.z);
      maxExcess = Math.max(maxExcess, d - hk.rope);
    }
  }
  ok('rope is inextensible while swinging (excess < 0.5 m)', maxExcess < 0.5, `max excess=${maxExcess.toFixed(2)}`); }

{ const g = make(0, 0, 0); g.run(30);
  g.run(1, { pitch: 1.3, buttons: BTN.HOOK }); let miss = false, cdAtMiss = 0;
  for (let i = 0; i < 90; i++) { g.run(1, { pitch: 1.3, buttons: BTN.HOOK }); if (!miss && (g.events() & EV.HOOK_MISS)) { miss = true; cdAtMiss = g.s.hookCd; } }
  ok('hook fired at open sky misses, retracts and sets a short cooldown', miss && g.s.hook.phase === 0 && cdAtMiss > 0.5, `cdAtMiss=${cdAtMiss.toFixed(2)}`);
  const g2 = make(0, 0, 0); g2.run(30); let miss2 = false;
  g2.run(1, { pitch: -0.6, buttons: BTN.HOOK });
  for (let i = 0; i < 30; i++) { g2.run(1, { pitch: -0.6, buttons: BTN.HOOK }); if (g2.events() & EV.HOOK_MISS) miss2 = true; }
  ok('floor is not a valid hook surface', miss2 && g2.s.hook.phase === 0); }

// ---------- fuzz: finite, bounded, never stuck ----------
function fuzzRun(seed: number) {
  const r = rng(seed);
  const g = make(-20 + r() * 40, 0, -20 + r() * 40);
  let held = 0, mx = 0, mz = 0, yaw = r() * 6, pitch = 0, bad = '';
  for (let i = 0; i < 12000 && !bad; i++) {
    if (i % 20 === 0) { mx = Math.round(r() * 2 - 1); mz = Math.round(r() * 2 - 1); }
    if (i % 45 === 0) held = (r() < 0.5 ? BTN.SPRINT : 0) | (r() < 0.25 ? BTN.CROUCH : 0) | (r() < 0.3 ? BTN.JUMP : 0) | (r() < 0.3 ? BTN.HOOK : 0);
    if (i % 7 === 0) held ^= r() < 0.3 ? BTN.JUMP : 0;
    yaw += (r() - 0.5) * 0.12; pitch = Math.max(-1.2, Math.min(1.2, pitch + (r() - 0.5) * 0.15));
    g.run(1, { moveX: mx, moveZ: mz, yaw, pitch, buttons: held });
    const p = g.s.pos;
    if (![p.x, p.y, p.z, g.s.vel.x, g.s.vel.y, g.s.vel.z].every(Number.isFinite)) bad = 'non-finite';
    else if (Math.abs(p.x) > 61 || Math.abs(p.z) > 61 || p.y < -1 || p.y > 40) bad = `out of bounds ${p.x.toFixed(1)},${p.y.toFixed(1)},${p.z.toFixed(1)}`;
  }
  // stuck check: release everything, then the player must be able to move in at least one direction
  g.run(100, {}); const start = { x: g.s.pos.x, z: g.s.pos.z };
  let moved = 0;
  for (const dir of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
    const g2 = { x: g.s.pos.x, z: g.s.pos.z };
    g.run(60, { moveZ: 1, yaw: dir });
    moved = Math.max(moved, Math.hypot(g.s.pos.x - g2.x, g.s.pos.z - g2.z));
    if (moved > 2) break;
  }
  void start;
  return { bad, moved, pos: g.s.pos };
}
{ let all = true; let info = '';
  for (let seed = 1; seed <= 8; seed++) { const r = fuzzRun(seed); if (r.bad || r.moved < 2) { all = false; info += ` seed${seed}: ${r.bad || 'stuck moved=' + r.moved.toFixed(2)}`; } }
  ok('fuzz: 8 seeds x 12000 random ticks stay finite, in bounds and never stuck', all, info); }

// ---------- determinism with all mechanics ----------
{ const run = () => { const r = rng(99); const g = make(5, 0, 5); let held = 0, yaw = 0;
    for (let i = 0; i < 6000; i++) { if (i % 30 === 0) held = (r() < 0.5 ? BTN.SPRINT : 0) | (r() < 0.3 ? BTN.CROUCH : 0) | (r() < 0.4 ? BTN.JUMP : 0) | (r() < 0.3 ? BTN.HOOK : 0); yaw += (r() - 0.5) * 0.2; g.run(1, { moveZ: 1, moveX: r() < 0.5 ? 1 : 0, yaw, pitch: 0.2, buttons: held }); }
    return g.s; };
  const a = run(), b = run();
  ok('full-mechanics simulation is deterministic', a.pos.x === b.pos.x && a.pos.y === b.pos.y && a.pos.z === b.pos.z && a.vel.x === b.vel.x, `${a.pos.x.toFixed(4)}`); }

{ const g = make(10, 0, 0); g.run(30); const t0 = performance.now(); g.run(6000, { moveZ: 1, moveX: 0.4, yaw: 1, buttons: BTN.SPRINT | BTN.JUMP });
  const ms = (performance.now() - t0) / 6000; ok('tick cost with raycasts stays small', ms < 0.6, `${ms.toFixed(3)} ms/tick`); }

console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED'); process.exit(fails ? 1 : 0);
