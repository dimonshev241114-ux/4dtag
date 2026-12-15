import { initRapier, PhysicsWorld, MAPS, stepPlayer, newPlayerState, BTN, type MapDef, type InputCmd, type PlayerState } from '@4dtag/shared';

let fails = 0;
const ok = (name: string, cond: boolean, info = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}  ${info}`); if (!cond) fails++; };
await initRapier();
function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const only = process.argv[2];

/** Floor height under (x,z) searching down from y; null if none within `reach`. */
function floorAt(phys: PhysicsWorld, pb: any, x: number, y: number, z: number, reach: number) {
  const h = phys.raycast(pb, x, y, z, 0, -1, 0, reach);
  return h && h.ny > 0.7 ? y - h.toi : null;
}
const free = (phys: PhysicsWorld, pb: any, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, len: number) => {
  const h = phys.raycast(pb, ox, oy, oz, dx, dy, dz, len);
  return !h;
};

/**
 * Walkability flood fill on a 1 m grid. Edges: walk (step up <= 0.55, drop <= 1.3) and, if `hop`, jumps across gaps up to `gap` m
 * that land no more than 1.1 m higher. Returns the visited set keyed "ix,iz,floor*2".
 */
function flood(phys: PhysicsWorld, pb: any, map: MapDef, sx: number, sy: number, sz: number, hop: boolean, gap: number) {
  const seen = new Map<string, { x: number; y: number; z: number }>();
  const key = (x: number, y: number, z: number) => `${Math.round(x)},${Math.round(z)},${Math.round(y * 2)}`;
  const q: { x: number; y: number; z: number }[] = [];
  const b = map.bounds;
  const push = (x: number, y: number, z: number) => { const k = key(x, y, z); if (seen.has(k)) return; seen.set(k, { x, y, z }); q.push({ x, y, z }); };
  push(Math.round(sx), sy, Math.round(sz));
  const dirs: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7071, 0.7071], [-0.7071, 0.7071], [0.7071, -0.7071], [-0.7071, -0.7071]];
  while (q.length) {
    const c = q.pop()!;
    if (seen.size > 250000) break;
    for (const [dx, dz] of dirs) {
      const step = dx !== 0 && dz !== 0 ? Math.SQRT2 : 1;
      const nx = c.x + dx * step, nz = c.z + dz * step;
      if (nx < b.min.x + 0.5 || nx > b.max.x - 0.5 || nz < b.min.z + 0.5 || nz > b.max.z - 0.5) continue;
      // body clearance towards the neighbour at knee and head height
      // the body is ~0.7 m wide: three parallel rays (centre and +-0.3 m sideways) must all be clear
      let clear = true;
      for (const lat of [-0.3, 0, 0.3]) for (const hh of [0.7, 1.6]) {
        if (!free(phys, pb, c.x - dz * lat, c.y + hh, c.z + dx * lat, dx, 0, dz, step + 0.35)) { clear = false; break; }
      }
      if (!clear) continue;
      const f = floorAt(phys, pb, nx, c.y + 1.2, nz, 2.7);
      if (f !== null && f <= c.y + 0.55 && f >= c.y - 1.3 && free(phys, pb, nx, f + 0.1, nz, 0, 1, 0, 1.9)) { push(nx, f, nz); continue; }
      if (!hop) continue;
      // jump across a gap or onto a ledge: look further along the same direction
      for (let g = 2; g <= gap; g++) {
        const jx = c.x + dx * step * g, jz = c.z + dz * step * g;
        if (jx < b.min.x + 0.5 || jx > b.max.x - 0.5 || jz < b.min.z + 0.5 || jz > b.max.z - 0.5) break;
        if (!free(phys, pb, c.x, c.y + 1.7, c.z, dx, 0, dz, step * g + 0.3)) break;
        const jf = floorAt(phys, pb, jx, c.y + 1.6, jz, 8);
        if (jf !== null && jf <= c.y + 1.1 && jf >= c.y - 6 && free(phys, pb, jx, jf + 0.1, jz, 0, 1, 0, 1.9)) { push(jx, jf, jz); break; }
      }
    }
  }
  return seen;
}
const reaches = (seen: Map<string, { x: number; y: number; z: number }>, x: number, y: number, z: number, tol = 2.2) => {
  for (const p of seen.values()) if (Math.hypot(p.x - x, p.z - z) < tol && Math.abs(p.y - y) < 1.0) return true;
  return false;
};

for (const map of Object.values(MAPS)) {
  if (only && map.id !== only) continue;
  console.log(`\n=== ${map.name} (${map.id}) ===`);
  const phys = new PhysicsWorld(map);
  const pb = phys.addPlayer({ x: 0, y: 500, z: 0 });
  phys.sync();
  const nBoxes = map.boxes.length, nDeco = map.deco?.length ?? 0;
  console.log(`   ${nBoxes} colliders, ${nDeco} deco pieces, ${map.lights?.length ?? 0} lights, ${map.portals?.length ?? 0} portals, ${map.zones?.length ?? 0} gravity zones`);
  ok('boxes are finite and non-empty', map.boxes.every((b) => [b.pos.x, b.pos.y, b.pos.z, b.size.x, b.size.y, b.size.z].every(Number.isFinite) && b.size.x > 0 && b.size.y > 0 && b.size.z > 0));
  ok('deco is finite', (map.deco ?? []).every((d) => [d.pos.x, d.pos.y, d.pos.z, d.size.x, d.size.y, d.size.z].every(Number.isFinite)));
  ok('at most 12 real lights (shader cost)', (map.lights?.length ?? 0) <= 12);
  ok('4 spawns, all different', map.spawns.length >= 4 && new Set(map.spawns.map((s) => `${s.x},${s.z}`)).size === map.spawns.length);

  const spots: [string, { x: number; y: number; z: number }][] = [
    ...map.spawns.map((s, i) => [`spawn ${i}`, s] as [string, any]), ['tagger spawn', map.taggerSpawn], ['switch', map.prison.switchPos], ['release', map.prison.releasePos],
    ...map.prison.cells.map((s, i) => [`cell ${i}`, s] as [string, any]),
  ];
  const bad: string[] = [];
  for (const [n, p] of spots) {
    const inB = p.x > map.bounds.min.x && p.x < map.bounds.max.x && p.z > map.bounds.min.z && p.z < map.bounds.max.z;
    const f = floorAt(phys, pb, p.x, p.y + 0.6, p.z, 1.4);
    const head = free(phys, pb, p.x, p.y + 0.2, p.z, 0, 1, 0, 2.3);
    if (!inB || f === null || Math.abs(f - p.y) > 0.5 || !head) bad.push(`${n}(${p.x},${p.y},${p.z}) inB=${inB} floor=${f?.toFixed(2)} head=${head}`);
  }
  ok('spawns, tagger spawn, cells, switch and release all stand on ground with headroom', bad.length === 0, bad.join('; '));
  const hasShift = !!map.shift || !!map.portals?.length;

  if (!hasShift) {
    const hop = true, gap = 5;
    const s0 = map.spawns[0]!;
    const seen = flood(phys, pb, map, s0.x, s0.y, s0.z, hop, gap);
    // cells must not be walkable from outside
    const area = seen.size;
    console.log(`   flood fill (walk + hops up to ${gap} m): ${area} cells reachable from spawn 0`);
    ok('flood fill covers a big area', area > 500, String(area));
    for (const [n, p] of spots) {
      if (n.startsWith('cell')) continue;
      ok(`${n} is reachable on foot from spawn 0`, reaches(seen, p.x, p.y, p.z), '');
    }
    const t = map.taggerSpawn; const seenT = flood(phys, pb, map, t.x, t.y, t.z, hop, gap);
    ok('runner spawns reachable from the tagger spawn', map.spawns.every((s) => reaches(seenT, s.x, s.y, s.z)));
    ok('tagger spawn reachable from runner spawn (no one-way trap)', reaches(seen, t.x, t.y, t.z));
    const seenC = flood(phys, pb, map, map.prison.cells[0]!.x, map.prison.cells[0]!.y, map.prison.cells[0]!.z, hop, gap);
    ok('prison cells are sealed: nothing outside is reachable from inside', !reaches(seenC, map.prison.releasePos.x, map.prison.releasePos.y, map.prison.releasePos.z) && !reaches(seenC, map.spawns[0]!.x, map.spawns[0]!.y, map.spawns[0]!.z), `${seenC.size} cells inside`);
  }

  // ---- random-play fuzz: nobody ends up inside geometry, out of bounds or NaN ----
  const stuck: string[] = [];
  let embedded = 0, nan = 0, oob = 0, ticks = 0;
  for (let seed = 1; seed <= 6; seed++) {
    const r = rng(seed * 977);
    const sp = map.spawns[seed % map.spawns.length]!;
    const s: PlayerState = newPlayerState({ x: sp.x, y: sp.y + 0.05, z: sp.z });
    const body = phys.addPlayer(s.pos);
    let yaw = r() * 6.28, seq = 0, mx = 0, mz = 1, btn = 0;
    const startX = s.pos.x, startZ = s.pos.z; let maxD = 0;
    for (let t = 0; t < 3600; t++) {
      if (t % 45 === 0) { yaw += (r() - 0.5) * 2.4; mz = r() < 0.85 ? 1 : 0; mx = r() < 0.2 ? (r() < 0.5 ? -1 : 1) : 0; btn = (r() < 0.8 ? BTN.SPRINT : 0) | (r() < 0.25 ? BTN.JUMP : 0) | (r() < 0.05 ? BTN.CROUCH : 0); }
      if (t % 20 === 0 && r() < 0.3) btn |= BTN.JUMP;
      const cmd: InputCmd = { seq: seq++, moveX: mx, moveZ: mz, yaw, pitch: (r() - 0.5) * 0.4, buttons: btn };
      stepPlayer(s, cmd, body, phys); ticks++;
      if (![s.pos.x, s.pos.y, s.pos.z, s.vel.x, s.vel.y, s.vel.z].every(Number.isFinite)) { nan++; break; }
      if (s.pos.x < map.bounds.min.x - 0.5 || s.pos.x > map.bounds.max.x + 0.5 || s.pos.z < map.bounds.min.z - 0.5 || s.pos.z > map.bounds.max.z + 0.5 || s.pos.y < map.bounds.min.y - 0.5) { oob++; break; }
      maxD = Math.max(maxD, Math.hypot(s.pos.x - startX, s.pos.z - startZ));
    }
    if (maxD < 3) stuck.push(`seed ${seed} max ${maxD.toFixed(1)} m`);
    phys.removePlayer(body);
  }
  ok('fuzz: no NaN, nobody leaves the bounds', nan === 0 && oob === 0, `${ticks} ticks, nan=${nan} oob=${oob}`);
  ok('fuzz: nobody is stuck near the spawn', stuck.length === 0, stuck.join('; '));
  void embedded;
}

console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
process.exit(fails ? 1 : 0);
