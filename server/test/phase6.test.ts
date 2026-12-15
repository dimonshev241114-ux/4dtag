import { initRapier, PhysicsWorld, stepPlayer, newPlayerState, resolveDimensionOverlap, encodeFull, decodeFull, EV, DT, MOVE, DIMLAB_MAP, BTN, type InputCmd, type PlayerState, type PortalDef } from '@4dtag/shared';

let fails = 0;
const ok = (name: string, cond: boolean, info = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}  ${info}`); if (!cond) fails++; };
await initRapier();
function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

const MAP = DIMLAB_MAP;
const E = -Math.PI / 2, W = Math.PI / 2, N = 0, S = 3.1415;   // yaw to face east/west/north/south (forward = (-sin yaw, -cos yaw))

function make(x: number, y: number, z: number, dim: 0 | 1 = 0) {
  const phys = new PhysicsWorld(MAP);
  if (dim !== 0) phys.setDimension(dim);
  const s = newPlayerState({ x, y: y + 0.05, z });
  const pb = phys.addPlayer(s.pos);
  let seq = 0, evAll = 0, transits = 0;
  const base: InputCmd = { seq: 0, moveX: 0, moveZ: 0, yaw: 0, pitch: 0, buttons: 0 };
  const tick = (c: Partial<InputCmd> = {}) => { stepPlayer(s, { ...base, seq: seq++, ...c }, pb, phys); evAll |= s.events; if (s.events & EV.PORTAL) transits++; };
  const run = (n: number, c: Partial<InputCmd> = {}, each?: () => void) => { for (let i = 0; i < n; i++) { tick(c); each?.(); } };
  /** run until a portal transit happens (or n ticks) */
  const runToTransit = (n: number, c: Partial<InputCmd>) => { for (let i = 0; i < n; i++) { tick(c); if (s.events & EV.PORTAL) return true; } return false; };
  return { s, pb, phys, run, tick, runToTransit, events: () => evAll, transits: () => transits };
}
const hs = (s: PlayerState) => Math.hypot(s.vel.x, s.vel.z);
const near = (a: number, b: number, e: number) => Math.abs(a - b) <= e;
const portal = (id: string) => MAP.portals!.find((p) => p.id === id)!;

/** is the capsule centre inside a solid box (shrunk by tol) of the current dimension? */
function insideSolid(phys: PhysicsWorld, s: PlayerState, tol = 0.25): string | null {
  for (const b of MAP.boxes) {
    if (b.dim !== undefined && b.dim !== phys.dimension) continue;
    if (b.yaw) continue;
    const hx = b.size.x / 2 + 0.35 - tol, hz = b.size.z / 2 + 0.35 - tol, hy = b.size.y / 2 + s.halfCyl + 0.35 - tol;
    if (Math.abs(s.pos.x - b.pos.x) < hx && Math.abs(s.pos.z - b.pos.z) < hz && Math.abs(s.pos.y - b.pos.y) < hy) return `box@(${b.pos.x},${b.pos.y},${b.pos.z})`;
  }
  return null;
}

// =================== map sanity ===================
{
  const ps = MAP.portals!;
  ok('portal ids are unique', new Set(ps.map((p) => p.id)).size === ps.length);
  ok('every portal links to an existing portal that links back, in the same dimension',
    ps.every((p) => { const q = ps.find((x) => x.id === p.link); return !!q && q.link === p.id && q.dim === p.dim; }));
  const phys = new PhysicsWorld(MAP); const pb = phys.addPlayer({ x: 0, y: 50, z: 0 });
  const blocked: string[] = [];
  for (const dim of [0, 1] as const) {
    phys.setDimension(dim);
    for (const p of phys.activePortals) {
      const nx = -Math.sin(p.yaw), nz = -Math.cos(p.yaw), rx = -nz, rz = nx;
      for (const lat of [-1.0, 0, 1.0]) for (const hgt of [0.5, 1.6, 2.8]) {
        const ox = p.pos.x + rx * lat + nx * 1.0, oz = p.pos.z + rz * lat + nz * 1.0;
        const hit = phys.raycast(pb, ox, hgt, oz, -nx, 0, -nz, 2.0);
        if (hit) blocked.push(`${p.id}@${lat},${hgt}`);
      }
    }
  }
  ok('every portal opening is physically clear (1 m each side)', blocked.length === 0, blocked.join(' '));
  phys.setDimension(0);
  // free space behind and in front for landing
  const drop = (name: string, x: number, z: number) => { const g = make(x, 0.1, z); g.run(60); return { name, ok: g.s.grounded && near(g.s.pos.y, 0.9, 0.15) && Math.hypot(g.s.pos.x - x, g.s.pos.z - z) < 0.3 }; };
  const spots = [...MAP.spawns.map((v, i) => ({ n: `spawn${i}`, x: v.x, z: v.z })), { n: 'tagger', x: MAP.taggerSpawn.x, z: MAP.taggerSpawn.z }, ...MAP.prison.cells.map((v, i) => ({ n: `cell${i}`, x: v.x, z: v.z })), { n: 'switch', x: MAP.prison.switchPos.x, z: MAP.prison.switchPos.z }, { n: 'release', x: MAP.prison.releasePos.x, z: MAP.prison.releasePos.z }];
  const bad = spots.map((p) => drop(p.n, p.x, p.z)).filter((r) => !r.ok).map((r) => r.name);
  ok('spawns, tagger spawn, prison cells, switch and release point all stand on solid ground', bad.length === 0, bad.join(' '));
  ok('map has portals, 3 gravity zones and a shift schedule', ps.length === 8 && MAP.zones!.length === 3 && !!MAP.shift);
}

// =================== portal transit ===================
{
  const g = make(0, 0.1, 8); g.run(20);
  const A = portal('A'), H1 = portal('H1');
  const went = g.runToTransit(200, { moveZ: 1, yaw: N });
  ok('walking into the hut door triggers a portal transit', went);
  ok('...and puts you at the hall gate H1, in front of it', Math.hypot(g.s.pos.x - H1.pos.x, g.s.pos.z - H1.pos.z) < 0.6 && g.s.pos.x < H1.pos.x + 0.01, `(${g.s.pos.x.toFixed(2)}, ${g.s.pos.z.toFixed(2)})`);
  ok('velocity turned with you: now heading west (-x)', g.s.vel.x < -4 && Math.abs(g.s.vel.z) < 0.5, `v=(${g.s.vel.x.toFixed(2)}, ${g.s.vel.z.toFixed(2)})`);
  ok('look direction rotated by the portal (yaw bias = +90 degrees)', near(g.s.yawBias, Math.PI / 2, 1e-6) && near(g.s.yaw, Math.PI / 2, 1e-6), `bias ${g.s.yawBias.toFixed(3)} yaw ${g.s.yaw.toFixed(3)}`);
  ok('grounded afterwards, height unchanged', near(g.s.pos.y, 0.9, 0.2));
  const sp0 = hs(g.s);
  g.run(120, { moveZ: 1, yaw: N });
  ok('keeps walking into the hall (no stall at the exit)', g.s.pos.x < -30 && hs(g.s) > 5, `x=${g.s.pos.x.toFixed(1)}`);
  ok('speed preserved through the portal', hs(g.s) > sp0 * 0.9);
  void A;
}
{
  // round trip: A -> H1 -> back through H1 -> A
  const g = make(0, 0.1, 8); g.run(20);
  g.runToTransit(200, { moveZ: 1, yaw: N });
  g.run(30, { moveZ: 1, yaw: N });
  // turn around (command yaw is relative to the portal bias) and walk back east
  const back = g.runToTransit(400, { moveZ: 1, yaw: E - g.s.yawBias });
  ok('walking back into the hall gate returns you to the hut door', back && Math.hypot(g.s.pos.x - 0, g.s.pos.z - 3) < 0.7 && g.s.pos.z > 2.9, `(${g.s.pos.x.toFixed(2)}, ${g.s.pos.z.toFixed(2)})`);
  ok('...heading south again, rotation bias back to 0', g.s.vel.z > 4 && near(Math.abs(g.s.yawBias), 0, 1e-6) || near(Math.abs(g.s.yawBias), 2 * Math.PI, 1e-6), `bias ${g.s.yawBias.toFixed(4)} vz ${g.s.vel.z.toFixed(2)}`);
}
{
  // the other way into the hall: hut west door B -> H2 (north wall of the hall), emerging heading south (+z)
  const g = make(1.5, 0.1, 0); g.run(20);
  const went = g.runToTransit(200, { moveZ: 1, yaw: W });
  const H2 = portal('H2');
  ok('hut west door leads to the hall north gate H2', went && Math.hypot(g.s.pos.x - H2.pos.x, g.s.pos.z - H2.pos.z) < 0.7, `(${g.s.pos.x.toFixed(2)}, ${g.s.pos.z.toFixed(2)})`);
  ok('...heading south into the hall', g.s.vel.z > 4 && Math.abs(g.s.vel.x) < 0.5, `v=(${g.s.vel.x.toFixed(2)}, ${g.s.vel.z.toFixed(2)})`);
  // and from the hall, H2 leads back into the hut lobby
  g.run(10, { moveZ: 1, yaw: W });
  const out = g.runToTransit(400, { moveZ: 1, yaw: N - g.s.yawBias });
  ok('going back through H2 comes out in the hut lobby', out && g.s.pos.x > -3.1 && g.s.pos.x < 3 && Math.abs(g.s.pos.z) < 3, `(${g.s.pos.x.toFixed(2)}, ${g.s.pos.z.toFixed(2)})`);
}
{
  // from behind a portal there is nothing: walk through the hut (door plane from the back) -> no transit
  const g = make(0, 0.1, 0); g.run(20);
  g.run(120, { moveZ: 1, yaw: S });
  ok('crossing a portal plane from behind does nothing (no transit)', g.transits() === 0 && g.s.pos.z > 5, `z=${g.s.pos.z.toFixed(2)}`);
  // the plain back door really is a normal doorway
  const h = make(0, 0.1, 0); h.run(20);
  h.run(120, { moveZ: 1, yaw: N });
  ok('the hut back door is an ordinary exit', h.transits() === 0 && h.s.pos.z < -6, `z=${h.s.pos.z.toFixed(2)}`);
}
{
  // aiming at the wall beside the door: no transit
  const g = make(2.2, 0.1, 8); g.run(20);
  g.run(100, { moveZ: 1, yaw: N });
  ok('aiming at the wall next to the door does not transit (frame is solid)', g.transits() === 0 && g.s.pos.z > 3.3, `z=${g.s.pos.z.toFixed(2)}`);
}
{
  // very fast approach does not tunnel past the plane
  const g = make(0, 0.1, 10); g.run(20);
  g.s.speedMul = 3;
  const went = g.runToTransit(100, { moveZ: 1, yaw: N, buttons: BTN.SPRINT });
  ok('28 m/s run into a portal still transits (no tunnelling)', went, `speed ${hs(g.s).toFixed(1)}`);
  ok('...and still moving fast at the exit', hs(g.s) > 20);
}
{
  // jump through: vertical momentum is kept
  const g = make(0, 0.1, 8); g.run(20);
  g.run(5, { moveZ: 1, yaw: N });
  g.tick({ moveZ: 1, yaw: N, buttons: BTN.JUMP });
  let vyAtTransit = NaN;
  for (let i = 0; i < 80; i++) { g.tick({ moveZ: 1, yaw: N, buttons: BTN.JUMP }); if (g.s.events & EV.PORTAL) { vyAtTransit = g.s.vel.y; break; } }
  ok('jumping through keeps the vertical velocity (arc continues)', Number.isFinite(vyAtTransit), `vy=${vyAtTransit}`);
}

// =================== endless corridor ===================
{
  const g = make(14, 0.1, -40); g.run(20);
  let minX = 99, maxX = -99, minZ = 99, maxZ = -99;
  g.run(900, { moveZ: 1, yaw: E, buttons: BTN.SPRINT }, () => { minX = Math.min(minX, g.s.pos.x); maxX = Math.max(maxX, g.s.pos.x); minZ = Math.min(minZ, g.s.pos.z); maxZ = Math.max(maxZ, g.s.pos.z); });
  ok('running east for 15 s down the corridor loops forever (>= 4 laps)', g.transits() >= 4, `transits ${g.transits()}, ~${(g.transits() * 28).toFixed(0)} m of corridor`);
  ok('...never leaves the 28 m corridor', minX > 12 && maxX < 48 && minZ > -43 && maxZ < -37, `x ${minX.toFixed(1)}..${maxX.toFixed(1)}, z ${minZ.toFixed(2)}..${maxZ.toFixed(2)}`);
  ok('...at full speed, no stalls at the portals', hs(g.s) > 9);
}

// =================== determinism + codec ===================
{
  const r = rng(77); const cmds: Partial<InputCmd>[] = [];
  for (let i = 0; i < 1500; i++) cmds.push({ moveZ: 1, moveX: i > 240 && r() < 0.2 ? 1 : 0, yaw: (Math.floor(i / 120) % 2 === 0 ? N : S), buttons: (r() < 0.05 ? BTN.JUMP : 0) | BTN.SPRINT });
  const run = () => { const g = make(0, 0.1, 8); cmds.forEach((c) => g.tick(c)); return { enc: encodeFull(g.s), t: g.transits() }; };
  const a = run(), b = run();
  ok('identical inputs give bit-identical state across portals', JSON.stringify(a.enc) === JSON.stringify(b.enc) && a.t > 0, `transits ${a.t}`);
  const s2 = newPlayerState({ x: 0, y: 0, z: 0 });
  ok('full-state codec carries yawBias', decodeFull(a.enc, s2) && JSON.stringify(encodeFull(s2)) === JSON.stringify(a.enc) && a.enc.length === 38);
}

// =================== gravity zones ===================
{
  const fall = (x: number, z: number, ticks: number) => { const g = make(x, 0.1, z); g.s.pos.y = 20; g.pb.body.setTranslation(g.s.pos, true); g.phys.sync(); g.s.grounded = false; g.s.airTicks = 99; const y0 = g.s.pos.y; g.run(ticks); return y0 - g.s.pos.y; };
  const normal = fall(0, -30, 30), moon = fall(-42, 12, 30), heavy = fall(38, 12, 30);
  ok('moon: falls ~0.3x as far in 0.5 s', near(moon / normal, 0.3, 0.06), `${moon.toFixed(2)} vs ${normal.toFixed(2)}`);
  ok('heavy: falls ~2.2x as far in 0.5 s', near(heavy / normal, 2.2, 0.25), `${heavy.toFixed(2)} vs ${normal.toFixed(2)}`);
  const jumpApex = (x: number, z: number) => { const g = make(x, 0.1, z); g.run(30); const y0 = g.s.pos.y; let top = y0; g.tick({ buttons: BTN.JUMP }); for (let i = 0; i < 200; i++) { g.tick({}); top = Math.max(top, g.s.pos.y); } return top - y0; };
  const jn = jumpApex(-30, -30), jm = jumpApex(-50, 20), jh = jumpApex(46, 6);
  ok('jump height: moon much higher, heavy lower than normal', jm > jn * 2.5 && jh < jn * 0.7, `normal ${jn.toFixed(2)} m, moon ${jm.toFixed(2)} m, heavy ${jh.toFixed(2)} m`);
  const g = make(0, 0.1, 34); let maxVy = 0;
  g.run(120, {}, () => { maxVy = Math.max(maxVy, g.s.vel.y); });
  ok('updraft column lifts a standing player and caps the rise speed at 9 m/s', g.s.pos.y > 6 && maxVy > 6 && maxVy <= 9.0001, `y=${g.s.pos.y.toFixed(1)} maxVy=${maxVy.toFixed(2)}`);
  const top = make(0, 0.1, 34); top.run(90);
  let reached = false;
  for (let i = 0; i < 240; i++) { top.tick({ moveX: 1, yaw: N }); if (top.s.grounded && top.s.pos.y > 16) { reached = true; break; } }
  ok('steering east out of the column lands on the high platform (y~16.9)', reached, `y=${top.s.pos.y.toFixed(1)} x=${top.s.pos.x.toFixed(1)}`);
}

// =================== dimensions ===================
{
  const toWall = (dim: 0 | 1, x: number) => { const g = make(x, 0.1, 9, dim); g.run(20); g.run(160, { moveZ: 1, yaw: S }); return g.s.pos.z; };
  const z0a = toWall(0, -12), z1a = toWall(1, -12);
  ok('dimension 0: wall at (-12,14) blocks; dimension 1: it is gone', z0a < 13.4 && z1a > 17, `${z0a.toFixed(2)} vs ${z1a.toFixed(2)}`);
  const z0b = toWall(0, 12), z1b = toWall(1, 12);
  ok('dimension 1 wall at (12,14) blocks only in dimension 1', z0b > 17 && z1b < 13.4, `${z0b.toFixed(2)} vs ${z1b.toFixed(2)}`);
  // switching while the world is live
  const g = make(-12, 0.1, 9); g.run(20);
  g.run(60, { moveZ: 1, yaw: S });
  const blockedAt = g.s.pos.z;
  g.phys.setDimension(1); resolveDimensionOverlap(g.s, g.pb, g.phys);
  g.run(100, { moveZ: 1, yaw: S });
  ok('shifting dimension mid-run opens the way', blockedAt < 13.4 && g.s.pos.z > 16, `${blockedAt.toFixed(2)} -> ${g.s.pos.z.toFixed(2)}`);
  // standing inside the wall that appears
  const h = make(12, 0.1, 14); h.run(20);
  const before = { ...h.s.pos };
  h.phys.setDimension(1);
  const moved = resolveDimensionOverlap(h.s, h.pb, h.phys);
  ok('a player inside the newly solid wall is pushed out', moved && !insideSolid(h.phys, h.s, 0), JSON.stringify(h.s.pos));
  ok('...by the shortest route (<= 1.5 m)', Math.hypot(h.s.pos.x - before.x, h.s.pos.y - before.y, h.s.pos.z - before.z) <= 1.5);
  h.run(60, {});
  ok('...and stays out afterwards', !insideSolid(h.phys, h.s, 0.1) && h.s.grounded);
  // rift portals exist only in dimension 1
  const r0 = make(-22, 0.1, 8, 0); r0.run(20);
  r0.run(120, { moveZ: 1, yaw: W });
  ok('dimension 0: the rift gate R1 is not there', r0.transits() === 0 && r0.s.pos.x < -30);
  const r1 = make(-22, 0.1, 8, 1); r1.run(20);
  const wentR = r1.runToTransit(160, { moveZ: 1, yaw: W });
  ok('dimension 1: R1 leads to R2 on the far side of the map', wentR && Math.hypot(r1.s.pos.x - 26, r1.s.pos.z - 8) < 1, `(${r1.s.pos.x.toFixed(1)}, ${r1.s.pos.z.toFixed(1)})`);
  // fuzz: flip dimension at random positions; nobody ends up inside solid geometry
  const rnd = rng(5); let bad = 0, moves = 0;
  const f = make(0, 0.1, 8);
  for (let i = 0; i < 300; i++) {
    f.s.pos.x = (rnd() - 0.5) * 40; f.s.pos.z = 4 + rnd() * 24; f.s.pos.y = 0.9 + rnd() * 5; f.s.vel.x = f.s.vel.y = f.s.vel.z = 0;
    f.pb.body.setTranslation(f.s.pos, true); f.phys.sync();
    if (insideSolid(f.phys, f.s, 0)) continue;   // started inside static geometry: not what this checks
    f.phys.setDimension((f.phys.dimension ^ 1) as 0 | 1);
    if (resolveDimensionOverlap(f.s, f.pb, f.phys)) moves++;
    if (insideSolid(f.phys, f.s, 0)) bad++;
    f.run(5, {});
  }
  ok('300 random dimension flips: nobody left inside solid geometry', bad === 0 && moves > 5, `bad ${bad}, resolved ${moves}`);
}

// =================== whole-map fuzz ===================
{
  let nan = 0, out = 0, stuck = 0, totalTransits = 0, embedded = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const r = rng(seed * 101);
    const starts = [[0, 8], [-14, -30], [14, -40], [-40, 12], [40, 12], [0, 34], [20, 20], [-26, 8]] as const;
    const st = starts[seed % starts.length]!;
    const g = make(st[0], 0.1, st[1], (seed & 1) as 0 | 1);
    let cmd: Partial<InputCmd> = {}, lastMove = 0, last = { ...g.s.pos };
    for (let t = 0; t < 4000; t++) {
      if (t % 25 === 0 && seed % 2 === 0 && r() < 0.7) {
        // head for the nearest portal that is active right now
        let best: PortalDef | null = null, bd = 1e9;
        for (const P of g.phys.activePortals) { const d = Math.hypot(P.pos.x - g.s.pos.x, P.pos.z - g.s.pos.z); if (d < bd) { bd = d; best = P; } }
        if (best) cmd = { moveZ: 1, yaw: Math.atan2(-(best.pos.x - g.s.pos.x), -(best.pos.z - g.s.pos.z)) - g.s.yawBias, buttons: r() < 0.5 ? BTN.SPRINT : 0 };
      } else if (t % 25 === 0) cmd = { moveX: Math.round(r() * 2 - 1), moveZ: r() < 0.85 ? 1 : -1, yaw: (r() * 2 - 1) * 3.14, pitch: (r() - 0.5) * 1.5, buttons: (r() < 0.25 ? BTN.JUMP : 0) | (r() < 0.6 ? BTN.SPRINT : 0) | (r() < 0.15 ? BTN.CROUCH : 0) | (r() < 0.25 ? BTN.HOOK : 0) };
      if (t % 700 === 699) { g.phys.setDimension((g.phys.dimension ^ 1) as 0 | 1); resolveDimensionOverlap(g.s, g.pb, g.phys); }
      g.tick(cmd);
      const p = g.s.pos;
      if (!Number.isFinite(p.x + p.y + p.z + g.s.vel.x + g.s.vel.y + g.s.vel.z)) { nan++; break; }
      const B = MAP.bounds;
      if (p.x < B.min.x - 0.01 || p.x > B.max.x + 0.01 || p.z < B.min.z - 0.01 || p.z > B.max.z + 0.01 || p.y > B.max.y + 0.01 || p.y < -2) out++;
      { const e = insideSolid(g.phys, g.s, 0.3); if (e) { embedded++; if (embedded <= 3) console.log(`   embedded seed ${seed} t ${t} dim ${g.phys.dimension} in ${e} pos (${p.x.toFixed(2)},${p.y.toFixed(2)},${p.z.toFixed(2)}) ev ${g.s.events} hook ${g.s.hook.phase}`); } }
      if (Math.hypot(p.x - last.x, p.z - last.z) > 0.05) lastMove = t;
      last = { ...p };
      if (t - lastMove > 900) { stuck++; break; }
    }
    totalTransits += g.transits();
  }
  ok('12 seeds x 4000 ticks of random play (with dimension flips): no NaN', nan === 0);
  ok('...always inside the play volume', out === 0, `${out} violations`);
  ok('...never embedded in solid geometry', embedded === 0, `${embedded} ticks embedded`);
  ok('...never permanently stuck', stuck === 0, `${stuck} stuck`);
  ok('...and the fuzz really exercised the portals', totalTransits > 20, `${totalTransits} transits`);
}

console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
process.exit(fails ? 1 : 0);
void MOVE; void DT; void ({} as PortalDef);
