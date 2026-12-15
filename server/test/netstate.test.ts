import { initRapier, PhysicsWorld, stepPlayer, newPlayerState, TRAINING_MAP, BTN, encodeFull, decodeFull, encodeView, decodeView, sanitizeCmd, cmdToWire, cmdFromWire, newHook, type PlayerState } from '@4dtag/shared';
let fails = 0; const ok = (n: string, c: boolean, i = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}  ${i}`); if (!c) fails++; };
await initRapier();

// 1. sanitizeCmd is idempotent and survives JSON
{ let allIdem = true, allJson = true;
  for (let i = 0; i < 2000; i++) {
    const raw = { seq: i, moveX: Math.random() * 3 - 1.5, moveZ: Math.random() * 3 - 1.5, yaw: (Math.random() - 0.5) * 50, pitch: (Math.random() - 0.5) * 6, buttons: Math.floor(Math.random() * 64) };
    const a = sanitizeCmd(raw)!; const b = sanitizeCmd(a)!;
    if (JSON.stringify(a) !== JSON.stringify(b)) allIdem = false;
    const w = cmdFromWire(JSON.parse(JSON.stringify(cmdToWire(a))))!;
    if (JSON.stringify(w) !== JSON.stringify(a)) allJson = false;
  }
  for (const yaw of [Math.PI, -Math.PI, Math.PI - 1e-6, 3.14158, 3.14159265, 3.1416, -3.1416, 6.2831, 9.42477]) { const a = sanitizeCmd({ seq: 1, moveX: 0, moveZ: 0, yaw, pitch: 0, buttons: 0 })!; if (JSON.stringify(a) !== JSON.stringify(sanitizeCmd(a))) allIdem = false; }
  ok('sanitizeCmd is idempotent (incl. yaw at +-PI)', allIdem); ok('cmd survives wire JSON round-trip bit-exactly', allJson); }

// 2. hostile commands are rejected / clamped
{ ok('NaN yaw rejected', sanitizeCmd({ seq: 1, moveX: 0, moveZ: 0, yaw: NaN, pitch: 0, buttons: 0 }) === null);
  ok('Infinity move rejected', sanitizeCmd({ seq: 1, moveX: Infinity, moveZ: 0, yaw: 0, pitch: 0, buttons: 0 }) === null);
  ok('negative / fractional seq rejected', sanitizeCmd({ seq: -1, moveX: 0, moveZ: 0, yaw: 0, pitch: 0, buttons: 0 }) === null && sanitizeCmd({ seq: 1.5, moveX: 0, moveZ: 0, yaw: 0, pitch: 0, buttons: 0 }) === null);
  const c = sanitizeCmd({ seq: 1, moveX: 50, moveZ: 50, yaw: 1e9, pitch: 99, buttons: 0xffff })!;
  ok('move axes clamped to [-1,1], buttons masked, pitch clamped, yaw wrapped', Math.abs(c.moveX) <= 1 && Math.abs(c.moveZ) <= 1 && c.buttons <= 15 && Math.abs(c.pitch) < 1.6 && Math.abs(c.yaw) <= Math.PI + 1e-3, JSON.stringify(c));
  ok('malformed wire cmds rejected', cmdFromWire([1, 2, 3]) === null && cmdFromWire('x') === null && cmdFromWire([1, 'a', 0, 0, 0, 0]) === null && cmdFromWire(null) === null); }

// 3. full state round trip through JSON preserves everything that drives the sim
{ const phys = new PhysicsWorld(TRAINING_MAP); const s = newPlayerState({ x: 10, y: 0.05, z: 0 }); const pb = phys.addPlayer(s.pos);
  let seq = 0; const step = (st: PlayerState, c: Partial<{ moveX: number; moveZ: number; yaw: number; pitch: number; buttons: number }>) => stepPlayer(st, sanitizeCmd({ seq: seq++, moveX: 0, moveZ: 0, yaw: 0, pitch: 0, buttons: 0, ...c })!, pb, phys);
  for (let i = 0; i < 30; i++) step(s, {});
  // grapple mid-flight so hook fields are non-trivial
  for (let i = 0; i < 12; i++) step(s, { yaw: -Math.PI / 2, pitch: 0.22, buttons: BTN.HOOK });
  const enc = JSON.parse(JSON.stringify(encodeFull(s))) as number[];
  const copy = newPlayerState({ x: 0, y: 0, z: 0 }); const good = decodeFull(enc, copy);
  const same = JSON.stringify(encodeFull(copy)) === JSON.stringify(enc);
  ok('full state encodes/decodes losslessly (hook active)', good && same && copy.hook.phase === s.hook.phase && copy.hook.phase !== 0, `hookPhase=${copy.hook.phase}`);
  ok('bad full-state arrays are rejected', !decodeFull([1, 2, 3], copy) && !decodeFull(enc.map((v, i) => (i === 3 ? NaN : v)), copy));
  const v = decodeView(JSON.parse(JSON.stringify(encodeView(7, s, 5))));
  ok('view round-trips incl. hook data', !!v && v.id === 7 && v.ev === 5 && !!v.hook && Math.abs(v.x - s.pos.x) < 1e-3);
  ok('malformed views rejected', decodeView([1, 2]) === null && decodeView(new Array(12).fill(NaN)) === null);
  void newHook; }

// 4. players never collide with or see each other in one world
{ const phys = new PhysicsWorld(TRAINING_MAP);
  const a = newPlayerState({ x: 0, y: 0.05, z: 0 }), b = newPlayerState({ x: 0, y: 0.05, z: 0 });
  const pa = phys.addPlayer(a.pos), pb2 = phys.addPlayer(b.pos); let seq = 0;
  for (let i = 0; i < 90; i++) { stepPlayer(a, { seq, moveX: 0, moveZ: 1, yaw: 0, pitch: 0, buttons: 0 }, pa, phys); stepPlayer(b, { seq: seq++, moveX: 0, moveZ: 0, yaw: 0, pitch: 0, buttons: 0 }, pb2, phys); }
  ok('overlapping players do not push each other', Math.abs(b.pos.z) < 1e-4 && a.pos.z < -5, `b.z=${b.pos.z.toExponential(1)} a.z=${a.pos.z.toFixed(2)}`);
  // a stands exactly on top of b's head position: ground probe must ignore b
  const c = newPlayerState({ x: 20, y: 0.05, z: 20 }); const pc = phys.addPlayer(c.pos);
  const d = newPlayerState({ x: 20, y: 0.05, z: 20 }); const pd = phys.addPlayer(d.pos);
  for (let i = 0; i < 60; i++) { stepPlayer(c, { seq: i, moveX: 0, moveZ: 0, yaw: 0, pitch: 0, buttons: 0 }, pc, phys); stepPlayer(d, { seq: i, moveX: 0, moveZ: 0, yaw: 0, pitch: 0, buttons: 0 }, pd, phys); }
  ok('co-located players both rest on the floor (not on each other)', Math.abs(c.pos.y - d.pos.y) < 1e-6 && c.pos.y < 0.95, `y=${c.pos.y.toFixed(3)}`);
  // hook ray from one player must pass through another
  const e = newPlayerState({ x: -20, y: 0.05, z: 20 }); const pe = phys.addPlayer(e.pos); const f = newPlayerState({ x: -20, y: 0.05, z: 15 }); phys.addPlayer(f.pos);
  for (let i = 0; i < 20; i++) stepPlayer(e, { seq: i, moveX: 0, moveZ: 0, yaw: 0, pitch: 0, buttons: 0 }, pe, phys);
  stepPlayer(e, { seq: 99, moveX: 0, moveZ: 0, yaw: 0, pitch: 0.0, buttons: BTN.HOOK }, pe, phys);
  ok('hook ray ignores other players (tag players cannot block it)', e.hook.total > 20, `total=${e.hook.total.toFixed(1)}`); }

console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED'); process.exit(fails ? 1 : 0);
