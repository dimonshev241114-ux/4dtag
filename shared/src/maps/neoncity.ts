import type { MapDef, SurfaceKind } from './types';
import { MapKit } from './kit';
import { v3 } from '../vec';

/**
 * Neon City: a rainy cyberpunk night district, 120 x 120 m.
 *
 * Layout (x east, z south, y up; ground top is y = 0):
 *  - Two 14 m avenues cross at a central plaza (holo tower + fountain). Each of the four blocks is a 3 x 3 grid of 14.8 m cells split by
 *    4 m alleys (wall-run alleys). Buildings are solid blocks 9 - 24 m tall with detailed facades, rooftops and signs.
 *  - Tall towers have an exterior spiral fire-escape stair (thin steel steps) so every roof can be reached on foot; roofs are linked by
 *    4 m jumps, a few bridges and the elevated monorail deck (y = 10) running east-west above the avenue.
 *  - Open cells: tagger parking lot (north-west), park, night market, basketball court.
 *  - South-east: the police yard with the prison cage (24, 34); open to the avenue on two sides.
 */
function build(): MapDef {
  const k = new MapKit();
  let seed = 0x4e30c17;
  const rnd = () => { seed = (seed + 0x6d2b79f5) >>> 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const rr = (a: number, b: number) => a + (b - a) * rnd();
  const glow = (x: number, y: number, z: number, color: number, intensity: number, range: number) => k.light(x, y, z, color, intensity * 7, range * 1.3);
  const pick = <T,>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)]!;

  const MAG = 0xff3d9a, CYA = 0x4cf2ff, YEL = 0xffd166, PUR = 0xb388ff, GRN = 0x5dffa8, ORA = 0xff7a3d;
  const NEON = [MAG, CYA, YEL, PUR, GRN, ORA] as const;
  const CAR_COLORS = [0x8b1e2d, 0x1d3f7a, 0xd8d8dc, 0x20232b, 0x2f6b4f, 0xc79a2b, 0x5a2f7a, 0x7c828c] as const;

  const C = (52.5 - 8) / 3;      // cell size 14.833
  const ALLEY = 4;
  /** x (or z) extent of cell index n (0..5; 0-2 west/north block, 3-5 east/south block) */
  const span = (n: number): [number, number] => {
    const a = n < 3 ? -59.5 + n * (C + ALLEY) : 7 + (n - 3) * (C + ALLEY);
    return [a, a + C];
  };

  // ------------------------------------------------------------------ ground, perimeter, roads
  k.ground(120, 120, 0x8c8f97, 'concrete');
  k.perimeter(60, 60, 14, 0x23262f, 'concrete');
  // perimeter detail: a band of neon at the top
  for (const s of [-1, 1]) {
    k.strip(0, 13.6, s * 59.35, 119, 0.18, 0.12, s < 0 ? MAG : CYA);
    k.strip(s * 59.35, 13.6, 0, 0.12, 0.18, 119, s < 0 ? CYA : MAG);
  }

  const road = (x0: number, z0: number, x1: number, z1: number) =>
    k.dbox((x0 + x1) / 2, 0.012, (z0 + z1) / 2, x1 - x0, 0.024, z1 - z0, 0x2b2c31, { mat: 'asphalt' });
  road(-59.5, -5, 59.5, 5);            // E-W avenue
  road(-5, -59.5, 5, -5);              // N-S avenue, north arm
  road(-5, 5, 5, 59.5);                // N-S avenue, south arm
  // kerbs (visual lip) along the road edges
  const kerb = (x0: number, z0: number, x1: number, z1: number) =>
    k.dbox((x0 + x1) / 2, 0.06, (z0 + z1) / 2, Math.max(0.28, x1 - x0), 0.12, Math.max(0.28, z1 - z0), 0x6d7078, { mat: 'concrete' });
  for (const s of [-1, 1]) {
    kerb(-59.5, s * 5, -5, s * 5); kerb(5, s * 5, 59.5, s * 5);
    kerb(s * 5, -59.5, s * 5, -5); kerb(s * 5, 5, s * 5, 59.5);
  }
  // lane markings: dashed yellow centre lines, white edge lines, zebra crossings and stop lines
  for (let x = -57; x < 57; x += 6) if (Math.abs(x) > 8) k.dbox(x, 0.032, 0, 3, 0.02, 0.16, 0xe8c547);
  for (let z = -57; z < 57; z += 6) if (Math.abs(z) > 8) k.dbox(0, 0.032, z, 0.16, 0.02, 3, 0xe8c547);
  for (const s of [-1, 1]) {
    k.dbox(0, 0.03, s * 2.9, 118, 0.02, 0.1, 0xcfd2d8);
    k.dbox(s * 2.9, 0.03, 0, 0.1, 0.02, 118, 0xcfd2d8);
  }
  for (const s of [-1, 1]) for (let i = -4; i <= 4; i++) {
    k.dbox(s * 7.6 + 0, 0.034, i * 1.05, 2.4, 0.02, 0.55, 0xd9dce2);   // zebra across the N-S arms (west/east of the plaza)... placed on the E-W avenue
    k.dbox(i * 1.05, 0.034, s * 7.6, 0.55, 0.02, 2.4, 0xd9dce2);
  }
  // arrows and the odd manhole
  for (const [x, z] of [[-30, -2], [32, 2], [-2, -30], [2, 32], [18, -2], [-18, 2]] as const) {
    k.cyl(x, 0.04, z, 1.1, 0.03, 0x3a3b40, { mat: 'metal' });
    k.cyl(x, 0.058, z, 0.8, 0.02, 0x4a4c52, { mat: 'metal' });
  }
  // wet-road puddles: dark glossy patches
  for (let i = 0; i < 46; i++) {
    const alongX = rnd() < 0.5;
    const x = alongX ? rr(-56, 56) : rr(-4.5, 4.5), z = alongX ? rr(-4.5, 4.5) : rr(-56, 56);
    if (Math.abs(x) < 7 && Math.abs(z) < 7) continue;
    k.dbox(x, 0.04, z, rr(1.4, 3.8), 0.01, rr(0.9, 2.4), 0x1d3050, { mat: 'glass' });
  }

  // ------------------------------------------------------------------ street furniture
  const lampPost = (x: number, z: number, armDx: number, armDz: number, color = 0xffd9a0) => {
    k.cyl(x, 3.6, z, 0.16, 7.2, 0x2a2c33, { mat: 'metal' });
    k.cyl(x, 0.3, z, 0.4, 0.6, 0x24262c, { mat: 'metal' });
    k.pipe(x, 7.0, z, x + armDx, 7.2, z + armDz, 0.1, 0x2a2c33, { mat: 'metal' });
    k.dbox(x + armDx, 7.1, z + armDz, 0.7, 0.14, 0.35, 0x2a2c33, { mat: 'metal' });
    k.dbox(x + armDx, 7.0, z + armDz, 0.55, 0.06, 0.25, color, { emissive: color, mat: 'neon' });
    // soft light pool on the pavement
    k.dbox(x + armDx, 0.026, z + armDz, 4.2, 0.008, 4.2, 0x4c4636, { mat: 'glass', emissive: 0x201c10 });
  };
  for (let x = -54; x <= 54; x += 12) if (Math.abs(x) > 9) {
    lampPost(x, -6.2, 0, 1.8); lampPost(x + 6, 6.2, 0, -1.8, 0xb9e4ff);
  }
  for (let z = -54; z <= 54; z += 12) if (Math.abs(z) > 9) {
    lampPost(-6.2, z, 1.8, 0, 0xb9e4ff); lampPost(6.2, z + 6, -1.8, 0);
  }
  const bench = (x: number, z: number, alongX: boolean) => {
    const sx = alongX ? 1.8 : 0.55, sz = alongX ? 0.55 : 1.8;
    k.dbox(x, 0.45, z, sx, 0.08, sz, 0x6a4a2c, { mat: 'wood' });
    k.dbox(alongX ? x : x + 0.25, 0.8, alongX ? z + 0.25 : z, alongX ? sx : 0.08, 0.5, alongX ? 0.08 : sz, 0x6a4a2c, { mat: 'wood' });
    for (const s of [-0.7, 0.7]) k.dbox(alongX ? x + s : x, 0.22, alongX ? z : z + s, alongX ? 0.08 : 0.5, 0.44, alongX ? 0.5 : 0.08, 0x22242a, { mat: 'metal' });
  };
  const bollard = (x: number, z: number, c = 0x30343c) => { k.cyl(x, 0.45, z, 0.22, 0.9, c, { mat: 'metal' }); k.dbox(x, 0.88, z, 0.2, 0.04, 0.2, YEL, { emissive: YEL, mat: 'neon' }); };
  const hydrant = (x: number, z: number) => { k.cyl(x, 0.4, z, 0.3, 0.8, 0xc02a2a, { mat: 'metal' }); k.cyl(x, 0.85, z, 0.36, 0.1, 0xc02a2a, { mat: 'metal' }); };
  const dumpster = (x: number, z: number, alongX: boolean, color = 0x2f5d3f) => {
    k.box(x, 0.6, z, alongX ? 1.9 : 1.1, 1.2, alongX ? 1.1 : 1.9, color, { mat: 'metal', tag: 'platform' });
    k.dbox(x, 1.25, z, alongX ? 2.0 : 1.2, 0.1, alongX ? 1.2 : 2.0, 0x23272d, { mat: 'metal' });
  };
  const trashBag = (x: number, z: number) => k.d('sphere', x, 0.28, z, 0.55, 0.5, 0.55, 0x15161a, { mat: 'rubber' });

  // vehicles ----------------------------------------------------------
  const car = (x: number, z: number, alongX: boolean, color: number, police = false) => {
    const L = 4.4, Wd = 1.9;
    const sx = alongX ? L : Wd, sz = alongX ? Wd : L;
    k.box(x, 0.62, z, sx, 0.84, sz, color, { mat: 'metal', tag: 'platform' });                              // body (collider + visual)
    k.box(x, 1.24, z, alongX ? 2.4 : 1.7, 0.45, alongX ? 1.7 : 2.4, color, { mat: 'metal', tag: 'platform' }); // cabin
    // glass band around the cabin
    k.dbox(x, 1.28, z, alongX ? 2.42 : 1.72, 0.32, alongX ? 1.72 : 2.42, 0x0c1118, { mat: 'glass' });
    // wheels
    for (const a of [-1.35, 1.35]) for (const b of [-1, 1]) {
      const wx = alongX ? x + a : x + b * 0.98, wz = alongX ? z + b * 0.98 : z + a;
      k.cyl(wx, 0.34, wz, 0.68, 0.24, 0x0d0d10, alongX ? { mat: 'rubber', pitch: Math.PI / 2 } : { mat: 'rubber', roll: Math.PI / 2 });
    }
    // lights: white at +dir, red at -dir
    for (const b of [-0.65, 0.65]) {
      const hx = alongX ? x + L / 2 + 0.02 : x + b, hz = alongX ? z + b : z + L / 2 + 0.02;
      const tx = alongX ? x - L / 2 - 0.02 : x + b, tz = alongX ? z + b : z - L / 2 - 0.02;
      k.dbox(hx, 0.7, hz, alongX ? 0.06 : 0.4, 0.18, alongX ? 0.4 : 0.06, 0xfff2cf, { emissive: 0xfff2cf, mat: 'neon' });
      k.dbox(tx, 0.7, tz, alongX ? 0.06 : 0.4, 0.16, alongX ? 0.4 : 0.06, 0xff2a2a, { emissive: 0xaa1010, mat: 'neon' });
    }
    if (police) {
      k.dbox(x - (alongX ? 0.2 : 0), 1.55, z - (alongX ? 0 : 0.2), alongX ? 0.4 : 1.2, 0.12, alongX ? 1.2 : 0.4, 0x2255ff, { emissive: 0x2255ff, mat: 'neon' });
      k.dbox(x + (alongX ? 0.2 : 0), 1.55, z + (alongX ? 0 : 0.2), alongX ? 0.4 : 1.2, 0.12, alongX ? 1.2 : 0.4, 0xff2222, { emissive: 0xff2222, mat: 'neon' });
    }
  };

  // ------------------------------------------------------------------ buildings
  interface Style { color: number; mat: SurfaceKind; lit: number }
  const STYLES: Style[] = [
    { color: 0x7d828f, mat: 'concrete', lit: 0xffb866 },
    { color: 0xb98572, mat: 'brick', lit: 0xffd08a },
    { color: 0x606c80, mat: 'concrete', lit: 0x8fe6ff },
    { color: 0x7a6684, mat: 'concrete', lit: 0xff8fc8 },
    { color: 0x9a6f64, mat: 'brick', lit: 0xffc27a },
  ];
  interface Bld { x0: number; z0: number; x1: number; z1: number; h: number; st: Style; spiral?: 'N' | 'E' | 'S' | 'W'; police?: boolean }
  type FaceId = 'N' | 'E' | 'S' | 'W';
  const FACES: FaceId[] = ['N', 'E', 'S', 'W'];
  const onPerimeter = (f: number) => Math.abs(Math.abs(f) - 59.5) < 0.01;

  /** deco box stuck to a facade: `along` is the position along the face, `off` the gap between the wall and the box's inner side */
  const face = (b: Bld, f: FaceId) => {
    const alongX = f === 'N' || f === 'S';
    const fixed = f === 'N' ? b.z0 : f === 'S' ? b.z1 : f === 'W' ? b.x0 : b.x1;
    const sgn = f === 'N' || f === 'W' ? -1 : 1;
    const a = alongX ? b.x0 : b.z0, e = alongX ? b.x1 : b.z1;
    return { alongX, fixed, sgn, a, e, blocked: onPerimeter(fixed) };
  };
  const fd = (b: Bld, f: FaceId, along: number, y: number, w: number, h: number, depth: number, off: number, color: number, o: { mat?: SurfaceKind; emissive?: number } = {}) => {
    const F = face(b, f); const c = F.fixed + F.sgn * (off + depth / 2);
    if (F.alongX) k.dbox(along, y, c, w, h, depth, color, o); else k.dbox(c, y, along, depth, h, w, color, o);
  };

  const climbLanes: { x0: number; z0: number; x1: number; z1: number }[] = [];
  /** exterior stair ring around a building: thin steel steps, landings at the corners, rail and supports. Ends flush with the roof. */
  const SW = 1.6, RUN = 0.6;
  const spiral = (b: Bld, start: FaceId) => {
    const n = Math.ceil(b.h / 0.36), rise = b.h / n;
    let left = n, step = 0;
    let fi = FACES.indexOf(start);
    const metal = 0x4b505c;
    for (let guard = 0; guard < 4 && left > 0; guard++, fi = (fi + 1) % 4) {
      const f = FACES[fi]!;
      const len = f === 'N' || f === 'S' ? b.x1 - b.x0 : b.z1 - b.z0;
      const cap = Math.floor(len / RUN);
      const m = Math.min(left, cap);
      const yStart = step * rise;
      // step centres
      for (let i = 0; i < m; i++) {
        const top = (step + i + 1) * rise, thick = Math.min(top, 0.7);
        const t = i * RUN + RUN / 2;
        let cx: number, cz: number, sx: number, sz: number;
        if (f === 'N') { cx = b.x0 + t; cz = b.z0 - SW / 2; sx = RUN + 0.02; sz = SW; }
        else if (f === 'E') { cx = b.x1 + SW / 2; cz = b.z0 + t; sx = SW; sz = RUN + 0.02; }
        else if (f === 'S') { cx = b.x1 - t; cz = b.z1 + SW / 2; sx = RUN + 0.02; sz = SW; }
        else { cx = b.x0 - SW / 2; cz = b.z1 - t; sx = SW; sz = RUN + 0.02; }
        k.box(cx, top - thick / 2, cz, sx, thick, sz, metal, { mat: 'metal', tag: 'platform' });
        if (i % 4 === 0 && top > 1.6) { // support strut down to the ground on the outer edge
          const ox = f === 'E' ? SW / 2 - 0.1 : f === 'W' ? -SW / 2 + 0.1 : 0, oz = f === 'N' ? -SW / 2 + 0.1 : f === 'S' ? SW / 2 - 0.1 : 0;
          k.cyl(cx + ox, (top - thick) / 2, cz + oz, 0.12, top - thick, 0x2d3038, { mat: 'metal' });
        }
      }
      // hand-rail on the outer side
      const endTop = (step + m) * rise, startTop = yStart;
      const len2 = m * RUN;
      let p0: [number, number], p1: [number, number];
      if (f === 'N') { p0 = [b.x0, b.z0 - SW + 0.06]; p1 = [b.x0 + len2, b.z0 - SW + 0.06]; }
      else if (f === 'E') { p0 = [b.x1 + SW - 0.06, b.z0]; p1 = [b.x1 + SW - 0.06, b.z0 + len2]; }
      else if (f === 'S') { p0 = [b.x1, b.z1 + SW - 0.06]; p1 = [b.x1 - len2, b.z1 + SW - 0.06]; }
      else { p0 = [b.x0 - SW + 0.06, b.z1]; p1 = [b.x0 - SW + 0.06, b.z1 - len2]; }
      k.pipe(p0[0], startTop + 1.05, p0[1], p1[0], endTop + 1.05, p1[1], 0.07, 0xc9ccd4, { mat: 'metal' });
      k.pipe(p0[0], startTop + 0.55, p0[1], p1[0], endTop + 0.55, p1[1], 0.04, 0x9a9da6, { mat: 'metal' });
      for (let i = 0; i <= m; i += 3) {
        const q = i / m;
        k.cyl(p0[0] + (p1[0] - p0[0]) * q, startTop + (endTop - startTop) * q + 0.5, p0[1] + (p1[1] - p0[1]) * q, 0.05, 1.0, 0x9a9da6, { mat: 'metal' });
      }
      // a small emissive marker light every flight
      k.lamp((p0[0] + p1[0]) / 2, (startTop + endTop) / 2 + 1.25, (p0[1] + p1[1]) / 2, ORA, 0.18);
      step += m; left -= m;
      climbLanes.push({ x0: Math.min(p0[0], p1[0]) - 1, z0: Math.min(p0[1], p1[1]) - 1, x1: Math.max(p0[0], p1[0]) + 1, z1: Math.max(p0[1], p1[1]) + 1 });
      if (left > 0) { // corner landing at the height of the last step
        const top = step * rise;
        let lx: number, lz: number;
        if (f === 'N') { lx = b.x1 + SW / 2; lz = b.z0 - SW / 2; } else if (f === 'E') { lx = b.x1 + SW / 2; lz = b.z1 + SW / 2; }
        else if (f === 'S') { lx = b.x0 - SW / 2; lz = b.z1 + SW / 2; } else { lx = b.x0 - SW / 2; lz = b.z0 - SW / 2; }
        k.box(lx, top - 0.35, lz, SW, 0.7, SW, metal, { mat: 'metal', tag: 'platform' });
        k.cyl(lx, (top - 0.7) / 2, lz, 0.18, top - 0.7, 0x2d3038, { mat: 'metal' });
        k.lamp(lx, top + 1.2, lz, CYA, 0.2);
      }
    }
    if (left > 0) throw new Error(`neoncity: spiral stair does not fit (${left} steps left)`);
  };

  const building = (b: Bld) => {
    const { x0, z0, x1, z1, h, st } = b;
    k.slab(x0, 0, z0, x1, h, z1, st.color, { tag: 'wall', mat: st.mat });
    const roofY = h;
    for (const f of FACES) {
      const F = face(b, f); if (F.blocked) continue;
      const len = F.e - F.a;
      const street = Math.abs(Math.abs(F.fixed) - 7) < 0.01 || (F.alongX ? false : false);
      const open = b.police || street;
      // ground floor: shopfront on street / lot faces, plain doors and bins on alley faces
      const shop = street || (b.police && f === 'N');
      if (shop) {
        const neon = pick(NEON);
        for (let a = F.a + 1.0; a + 2.2 <= F.e - 0.8; a += 2.6) {
          fd(b, f, a + 1.1, 1.75, 2.2, 2.4, 0.06, 0.02, 0x10151c, { mat: 'metal' });
          fd(b, f, a + 1.1, 1.75, 2.0, 2.2, 0.05, 0.07, st.lit, { emissive: st.lit, mat: 'panel' });
          fd(b, f, a + 1.1, 1.75, 0.06, 2.2, 0.08, 0.1, 0x10151c, { mat: 'metal' });
        }
        fd(b, f, (F.a + F.e) / 2, 3.35, len - 1.2, 0.55, 0.12, 0.03, neon, { emissive: neon, mat: 'neon' });          // shop sign band
        fd(b, f, (F.a + F.e) / 2, 3.0, len - 0.8, 0.16, 0.7, 0.03, 0x20242c, { mat: 'metal' });                      // awning rail
        fd(b, f, (F.a + F.e) / 2, 3.12, len - 0.8, 0.08, 0.9, 0.03, neon, { emissive: neon, mat: 'neon' });
      } else {
        for (let a = F.a + 2.4; a + 1.2 <= F.e - 1.6; a += 5.5) fd(b, f, a, 1.1, 1.2, 2.2, 0.12, 0.02, 0x2a2e36, { mat: 'metal' });   // service doors
      }
      // window grid with randomly lit panes; sills and cornice
      for (let y = 4.6, fl = 0; y + 1.0 < roofY - 0.9; y += 3.2, fl++) {
        fd(b, f, (F.a + F.e) / 2, y - 0.95, len - 0.5, 0.12, 0.28, 0.02, 0x9a9ca6, { mat: 'concrete' });
        for (let a = F.a + 1.2; a + 1.3 <= F.e - 0.9; a += 2.4) {
          const lit = rnd() < 0.34;
          const tint = rnd() < 0.2 ? pick(NEON) : st.lit;
          if (lit) fd(b, f, a + 0.65, y, 1.3, 1.65, 0.06, 0.02, tint, { emissive: tint, mat: 'panel' });
          else fd(b, f, a + 0.65, y, 1.3, 1.65, 0.06, 0.02, 0x0b0f16, { mat: 'metal' });
          if (rnd() < 0.12) fd(b, f, a + 0.65, y - 0.65, 1.1, 0.7, 0.9, 0.06, 0x3a3e48, { mat: 'metal' });      // wall AC unit under the window
        }
      }
      fd(b, f, (F.a + F.e) / 2, roofY - 0.3, len + 0.6, 0.6, 0.45, 0.0, st.color, { mat: st.mat });             // cornice
      fd(b, f, (F.a + F.e) / 2, 3.7, len + 0.2, 0.14, 0.22, 0.0, 0x9a9ca6, { mat: 'concrete' });                // string course above the shopfront
      // vertical drain pipe
      if (rnd() < 0.6) { const a = F.a + rr(1.0, len - 1.0); fd(b, f, a, roofY / 2, 0.2, roofY, 0.2, 0.05, 0x3a3d44, { mat: 'metal' }); }
      // blade sign on avenue-facing walls
      if (street && roofY > 9 && rnd() < 0.75) {
        const col = pick(NEON), col2 = pick(NEON), along = F.a + rr(2.5, len - 2.5), y0 = rr(5.5, Math.min(roofY - 5, 11));
        const hh = rr(3.0, 4.6), out = 1.5;
        const cx = F.alongX ? along : F.fixed + F.sgn * (out / 2 + 0.05), cz = F.alongX ? F.fixed + F.sgn * (out / 2 + 0.05) : along;
        const sx = F.alongX ? 0.28 : out, sz = F.alongX ? out : 0.28;
        k.dbox(cx, y0 + hh / 2, cz, sx, hh, sz, 0x15171d, { mat: 'metal' });
        const bars = Math.floor(hh / 0.7);
        for (let i = 0; i < bars; i++) {
          const c = i % 2 ? col : col2;
          k.dbox(cx, y0 + 0.4 + i * 0.7, cz, F.alongX ? 0.34 : out - 0.2, 0.42, F.alongX ? out - 0.2 : 0.34, c, { emissive: c, mat: 'neon' });
        }
        k.pipe(F.alongX ? along : F.fixed, y0 + hh + 0.1, F.alongX ? F.fixed : along, cx, y0 + hh, cz, 0.05, 0x2a2d34, { mat: 'metal' });
      }
      void open;
    }
    // vertical neon trim on two corners of some buildings
    if (rnd() < 0.55 && roofY > 11) {
      const col = pick(NEON);
      for (const [cx, cz] of [[x1 + 0.09, z0 - 0.09], [x0 - 0.09, z1 + 0.09]] as const) {
        if (onPerimeter(cx) || onPerimeter(cz)) continue;
        k.dbox(cx, roofY / 2 + 1, cz, 0.18, roofY - 3, 0.18, col, { emissive: col, mat: 'neon' });
      }
    }
    // ------------- roof
    const px = [x0, x1], pz = [z0, z1];
    k.dbox((x0 + x1) / 2, roofY + 0.25, z0 + 0.15, x1 - x0, 0.5, 0.3, st.color, { mat: st.mat });
    k.dbox((x0 + x1) / 2, roofY + 0.25, z1 - 0.15, x1 - x0, 0.5, 0.3, st.color, { mat: st.mat });
    k.dbox(x0 + 0.15, roofY + 0.25, (z0 + z1) / 2, 0.3, 0.5, z1 - z0, st.color, { mat: st.mat });
    k.dbox(x1 - 0.15, roofY + 0.25, (z0 + z1) / 2, 0.3, 0.5, z1 - z0, st.color, { mat: st.mat });
    void px; void pz;
    k.dbox((x0 + x1) / 2, roofY + 0.012, (z0 + z1) / 2, x1 - x0 - 0.6, 0.024, z1 - z0 - 0.6, 0x3a3c42, { mat: 'asphalt' });  // roofing membrane
    // 3x3 slots for roof furniture
    const slots: [number, number][] = [];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) slots.push([x0 + (x1 - x0) * (0.2 + 0.3 * i), z0 + (z1 - z0) * (0.2 + 0.3 * j)]);
    for (let i = slots.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [slots[i], slots[j]] = [slots[j]!, slots[i]!]; }
    const kinds = ['hut', 'tank', 'ac', 'ac', 'dish', 'antenna', 'vent', 'board', 'ac'] as const;
    let hutDone = false;
    for (let i = 0; i < slots.length; i++) {
      const [sx, sz] = slots[i]!; const kind = kinds[i]!;
      if (b.police && kind !== 'ac' && kind !== 'antenna') continue;
      const nearLane = climbLanes.some((l) => sx > l.x0 - 1.5 && sx < l.x1 + 1.5 && sz > l.z0 - 1.5 && sz < l.z1 + 1.5);
      if (nearLane) continue;
      if (kind === 'hut' && !hutDone && roofY > 8) {
        hutDone = true;
        k.box(sx, roofY + 1.35, sz, 3.0, 2.7, 3.0, 0x5d6270, { tag: 'wall', mat: 'concrete' });
        k.dbox(sx, roofY + 1.1, sz + 1.52, 1.1, 2.1, 0.06, 0x16181e, { mat: 'metal' });
        k.lamp(sx, roofY + 2.5, sz + 1.6, 0xffe0a0, 0.25);
        k.dbox(sx, roofY + 2.78, sz, 3.3, 0.16, 3.3, 0x44484f, { mat: 'concrete' });
      } else if (kind === 'tank') {
        k.tank(sx, roofY, sz, 2.4, 3.0, 0x6b5648, rnd() < 0.5, 'metal');
        for (const lx of [-0.9, 0.9]) for (const lz of [-0.9, 0.9]) k.cyl(sx + lx, roofY + 0.4, sz + lz, 0.1, 0.8, 0x2d3038, { mat: 'metal' });
        k.cyl(sx, roofY + 3.3, sz, 2.2, 0.5, 0x6b5648, { mat: 'metal' });
      } else if (kind === 'ac') {
        k.dbox(sx, roofY + 0.55, sz, 2.2, 1.1, 1.5, 0x8d9199, { mat: 'metal' });
        for (const dx of [-0.55, 0.55]) k.cyl(sx + dx, roofY + 1.12, sz, 0.9, 0.06, 0x1b1d22, { mat: 'metal' });
        k.pipe(sx + 1.1, roofY + 0.5, sz, sx + 3.2, roofY + 0.5, sz + 0.5, 0.18, 0x777b84, { mat: 'metal' });
      } else if (kind === 'dish') {
        k.cyl(sx, roofY + 0.9, sz, 0.14, 1.8, 0x3a3d44, { mat: 'metal' });
        k.d('sphere', sx, roofY + 2.0, sz + 0.2, 1.5, 0.25, 1.5, 0xd8dbe0, { mat: 'metal', pitch: -0.7 });
      } else if (kind === 'antenna') {
        k.cyl(sx, roofY + 3.5, sz, 0.14, 7, 0x3a3d44, { mat: 'metal' });
        for (const yy of [2.5, 4.2, 5.8]) k.dbox(sx, roofY + yy, sz, 1.6 - yy * 0.1, 0.06, 0.06, 0x3a3d44, { mat: 'metal' });
        k.lamp(sx, roofY + 7.1, sz, 0xff2222, 0.32);
      } else if (kind === 'vent') {
        k.cyl(sx, roofY + 0.6, sz, 0.9, 1.2, 0x7a7e86, { mat: 'metal' });
        k.cyl(sx, roofY + 1.3, sz, 1.3, 0.2, 0x5a5e66, { mat: 'metal' });
      } else if (kind === 'board' && b.h > 11) {
        const col = pick(NEON), col2 = pick(NEON);
        k.dbox(sx, roofY + 3.9, sz, 7.5, 3.4, 0.3, 0x14161b, { mat: 'metal' });
        k.dbox(sx, roofY + 4.1, sz + 0.18, 6.8, 0.5, 0.06, col, { emissive: col, mat: 'neon' });
        k.dbox(sx, roofY + 3.2, sz + 0.18, 6.8, 1.0, 0.06, col2, { emissive: col2, mat: 'neon' });
        k.dbox(sx, roofY + 3.2, sz + 0.2, 4.6, 0.3, 0.06, 0x0a0a0e, { mat: 'metal' });
        for (const dx of [-2.8, 2.8]) k.cyl(sx + dx, roofY + 1.1, sz, 0.18, 2.2, 0x2d3038, { mat: 'metal' });
      }
    }
  };

  // heights per cell (rows = z, columns = x); 0 = open ground
  const H: number[][] = [
    [0, 18, 12, 12, 20, 9],
    [9, 0, 9, 18, 0, 12],
    [9, 15, 24, 15, 12, 15],
    [15, 12, 9, 0, 0, 9],
    [12, 15, 0, 0, 0, 9],
    [12, 9, 12, -1, -1, 12],       // -1: police station, built below
  ];
  const SPIRAL: Record<string, FaceId> = { '1,0': 'E', '4,0': 'E', '2,2': 'N', '3,1': 'N', '5,2': 'S', '1,4': 'N', '0,5': 'N' };
  const blds: (Bld | null)[][] = [];
  for (let r = 0; r < 6; r++) {
    blds.push([]);
    for (let c = 0; c < 6; c++) {
      const h = H[r]![c]!;
      if (h <= 0) { blds[r]!.push(null); continue; }
      const [x0, x1] = span(c), [z0, z1] = span(r);
      const st = STYLES[(c * 7 + r * 3 + (c ^ r)) % STYLES.length]!;
      blds[r]!.push({ x0, x1, z0, z1, h, st, spiral: SPIRAL[`${c},${r}`] });
    }
  }
  // climbs first (so the roof furniture knows where the stairs are), then facades
  for (const row of blds) for (const b of row) if (b?.spiral) spiral(b, b.spiral);
  for (const row of blds) for (const b of row) if (b) building(b);

  // police station: one long building over cells (3,5) and (4,5)
  const police: Bld = { x0: span(3)[0], x1: span(4)[1], z0: span(5)[0], z1: 59.5, h: 10, st: { color: 0x59657a, mat: 'concrete', lit: 0x9fd4ff }, police: true };
  building(police);
  // police details on the yard-facing wall (north face z = 44.67)
  {
    const zf = police.z0;
    k.dbox(24, 6.4, zf - 0.2, 14, 2.4, 0.3, 0x0d1c3a, { mat: 'metal' });
    k.dbox(24, 6.4, zf - 0.38, 13.2, 1.8, 0.08, 0x2d7bff, { emissive: 0x2d7bff, mat: 'neon' });
    k.dbox(24, 6.4, zf - 0.45, 4.0, 1.2, 0.06, 0xffffff, { emissive: 0xdde8ff, mat: 'neon' });
    k.dbox(24, 4.4, zf - 1.6, 9, 0.2, 3.2, 0x1b2540, { mat: 'metal' });                 // entrance canopy
    for (const dx of [-4, 4]) k.cyl(24 + dx, 2.2, zf - 2.9, 0.2, 4.4, 0x1b2540, { mat: 'metal' });
    for (let i = -3; i <= 3; i++) k.dbox(24 + i * 2, 1.2, zf - 0.08, 1.2, 2.4, 0.1, i % 2 ? 0x1c2a44 : 0x233352, { mat: 'metal' });    // garage doors / glazing
    for (const x of [10.5, 37.5]) { k.dbox(x, 3.1, zf - 0.3, 0.5, 0.3, 0.5, 0xff2222, { emissive: 0xff2222, mat: 'neon' }); k.dbox(x + 0.7, 3.1, zf - 0.3, 0.5, 0.3, 0.5, 0x2255ff, { emissive: 0x2255ff, mat: 'neon' }); }
  }
  const station5: Bld = { ...(blds[5]![5]!) };
  void station5;

  // ------------------------------------------------------------------ bridges and cables between equal-height roofs
  const adjacent = (a: Bld, b: Bld, alongX: boolean) => {
    if (a.spiral || b.spiral || Math.abs(a.h - b.h) > 0.01) return;
    if (alongX) {           // a left of b
      const zc = (Math.max(a.z0, b.z0) + Math.min(a.z1, b.z1)) / 2;
      k.box((a.x1 + b.x0) / 2, a.h - 0.15, zc, b.x0 - a.x1 + 0.6, 0.3, 2.2, 0x4a4f5a, { mat: 'metal', tag: 'platform' });
      for (const s of [-1.05, 1.05]) k.pipe(a.x1 - 0.3, a.h + 1.0, zc + s, b.x0 + 0.3, a.h + 1.0, zc + s, 0.06, 0xc9ccd4, { mat: 'metal' });
      k.lamp((a.x1 + b.x0) / 2, a.h + 1.2, zc, CYA, 0.22);
    } else {
      const xc = (Math.max(a.x0, b.x0) + Math.min(a.x1, b.x1)) / 2;
      k.box(xc, a.h - 0.15, (a.z1 + b.z0) / 2, 2.2, 0.3, b.z0 - a.z1 + 0.6, 0x4a4f5a, { mat: 'metal', tag: 'platform' });
      for (const s of [-1.05, 1.05]) k.pipe(xc + s, a.h + 1.0, a.z1 - 0.3, xc + s, a.h + 1.0, b.z0 + 0.3, 0.06, 0xc9ccd4, { mat: 'metal' });
      k.lamp(xc, a.h + 1.2, (a.z1 + b.z0) / 2, CYA, 0.22);
    }
  };
  const cable = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => {
    const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2, my = Math.min(y0, y1) - 0.45;
    k.pipe(x0, y0, z0, mx, my, mz, 0.05, 0x15161a, { mat: 'rubber' }); k.pipe(mx, my, mz, x1, y1, z1, 0.05, 0x15161a, { mat: 'rubber' });
  };
  for (let r = 0; r < 6; r++) for (let c = 0; c < 6; c++) {
    const a = blds[r]![c]; if (!a) continue;
    if (c < 5 && c !== 2) { const b = blds[r]![c + 1]; if (b) {
      adjacent(a, b, true);
      for (let i = 0; i < 2; i++) { const z = rr(Math.max(a.z0, b.z0) + 2, Math.min(a.z1, b.z1) - 2); const y = rr(5, Math.min(a.h, b.h) - 1.5); cable(a.x1, y, z, b.x0, y + rr(-0.8, 0.8), z + rr(-1, 1)); }
    } }
    if (r < 5 && r !== 2) { const b = blds[r + 1]![c]; if (b) {
      adjacent(a, b, false);
      for (let i = 0; i < 2; i++) { const x = rr(Math.max(a.x0, b.x0) + 2, Math.min(a.x1, b.x1) - 2); const y = rr(5, Math.min(a.h, b.h) - 1.5); cable(x, y, a.z1, x + rr(-1, 1), y + rr(-0.8, 0.8), b.z0); }
    } }
  }
  // cables across the avenues (high above the street)
  for (const z of [-30, 30, -48]) for (let i = 0; i < 2; i++) cable(-7, 9 + i * 1.5, z + i * 2, 7, 9.5 + i * 1.5, z + i * 2);
  for (const x of [-30, 30, 46]) for (let i = 0; i < 2; i++) cable(x + i * 2, 8.5 + i, -7, x + i * 2, 9 + i, 7);

  // ------------------------------------------------------------------ central plaza
  {
    k.box(0, 0.3, 0, 5, 0.6, 5, 0x4b5160, { mat: 'tile', tag: 'platform' });             // tower plinth
    k.cyl(0, 3.2, 0, 1.2, 5.2, 0x1b2230, { mat: 'metal' });
    k.cyl(0, 4.0, 0, 0.8, 7.0, CYA, { mat: 'glass', emissive: 0x2290aa });                   // hologram column
    for (const y of [1.8, 3.4, 5.0, 6.6]) k.cyl(0, y, 0, 3.0 - y * 0.15, 0.06, MAG, { emissive: MAG, mat: 'neon' });
    k.d('sphere', 0, 8.2, 0, 1.8, 1.8, 1.8, CYA, { emissive: CYA, mat: 'neon' });
    glow(0, 5.5, 0, CYA, 90, 34);
    // collider for the tower (small, so the plinth edge is the only thing players catch)
    k.box(0, 3.0, 0, 1.0, 6.0, 1.0, 0x1b2230, { tag: 'wall', mat: 'metal', grapple: true });
    // fountain ring: four low walls around the plinth, glossy water inside
    for (const [x, z, w, d] of [[0, -4.2, 9, 0.6], [0, 4.2, 9, 0.6], [-4.2, 0, 0.6, 7.8], [4.2, 0, 0.6, 7.8]] as const) k.box(x, 0.3, z, w, 0.6, d, 0x6d7280, { mat: 'concrete', tag: 'platform' });
    k.dbox(0, 0.09, 0, 7.8, 0.02, 7.8, 0x1b3c66, { mat: 'glass', emissive: 0x0c2a44 });
    for (const [x, z] of [[-6, -6], [6, -6], [-6, 6], [6, 6]] as const) { bollard(x, z); }
    for (const [x, z] of [[-6.2, -3.2], [6.2, 3.2]] as const) bench(x, z, false);
  }

  // ------------------------------------------------------------------ monorail (y = 10 deck over the E-W avenue)
  {
    const DY = 10;
    k.slab(-58.6, DY - 0.5, -3, 58.6, DY, 3, 0x4a4f5c, { mat: 'concrete', tag: 'platform' });
    for (const s of [-1, 1]) {
      k.dbox(0, DY - 0.9, s * 2.2, 117, 0.8, 0.5, 0x2e323c, { mat: 'concrete' });          // under-deck girders
      k.dbox(0, DY + 0.4, s * 2.95, 117, 0.8, 0.12, 0x3b3f4a, { mat: 'concrete' });         // low edge wall (deco only)
    }
    for (const s of [-0.9, 0.9]) k.dbox(0, DY + 0.06, s, 117, 0.1, 0.16, 0x8f949e, { mat: 'metal' });  // rails
    for (let x = -57; x < 57; x += 1.2) k.dbox(x, DY + 0.03, 0, 0.3, 0.05, 2.6, 0x30333a, { mat: 'wood' });    // sleepers
    for (const x of [-54, -36, -12, 12, 36, 54]) {
      k.box(x, DY / 2 - 0.25, 0, 1.2, DY - 0.5, 1.2, 0x555b69, { tag: 'wall', mat: 'concrete' });                // pillars (wall-runnable)
      k.dbox(x, DY - 0.7, 0, 1.9, 0.5, 5, 0x555b69, { mat: 'concrete' });
      k.strip(x, DY / 2, -0.62, 0.08, DY - 1.5, 0.05, CYA);
    }
    // parked train (two cars) on the deck
    k.box(24, DY + 1.35, 0, 22, 2.7, 3.0, 0xcfd3da, { mat: 'metal', tag: 'platform', wallRun: true });
    k.dbox(24, DY + 2.0, 1.52, 21, 0.8, 0.05, 0x0d1520, { mat: 'glass' }); k.dbox(24, DY + 2.0, -1.52, 21, 0.8, 0.05, 0x0d1520, { mat: 'glass' });
    k.dbox(24, DY + 1.1, 1.52, 21.4, 0.12, 0.05, MAG, { emissive: MAG, mat: 'neon' }); k.dbox(24, DY + 1.1, -1.52, 21.4, 0.12, 0.05, MAG, { emissive: MAG, mat: 'neon' });
    for (let i = 0; i < 6; i++) for (const s of [-1, 1]) k.dbox(15 + i * 3.6, DY + 1.0, s * 1.52, 1.1, 2.0, 0.04, 0x8f949e, { mat: 'metal' });
    k.dbox(12.9, DY + 1.9, 0, 0.1, 0.8, 2.4, 0xfff2cf, { emissive: 0xfff2cf, mat: 'neon' });
    // station canopy on the west half
    for (const x of [-48, -36, -24]) for (const s of [-1, 1]) k.cyl(x, DY + 2.2, s * 2.75, 0.2, 4.4, 0x30343c, { mat: 'metal' });
    k.dbox(-36, DY + 4.5, 0, 28, 0.2, 6.2, 0x30343c, { mat: 'metal' });
    k.dbox(-36, DY + 4.38, 0, 27, 0.05, 5.4, 0x2d7bff, { emissive: 0x2d7bff, mat: 'neon' });
    glow(-36, DY + 3.8, 0, 0xcfe4ff, 55, 24);
    // stairs: west end up from the south side, east end up from the north side
    const flight = (x0: number, z: number, dirX: 1 | -1, zEdge: number) => {
      const n = Math.ceil(DY / 0.36), rise = DY / n;
      for (let i = 0; i < n; i++) {
        const top = (i + 1) * rise, thick = Math.min(top, 0.7);
        k.box(x0 + dirX * (i * RUN + RUN / 2), top - thick / 2, z, RUN + 0.02, thick, 2.2, 0x4b505c, { mat: 'metal', tag: 'platform' });
        if (i % 4 === 0 && top > 1.6) k.cyl(x0 + dirX * (i * RUN + RUN / 2), (top - thick) / 2, z + zEdge * 1.0, 0.12, top - thick, 0x2d3038, { mat: 'metal' });
      }
      const x1 = x0 + dirX * n * RUN;
      k.pipe(x0, 1.05, z + zEdge * 1.05, x1, DY + 1.05, z + zEdge * 1.05, 0.07, 0xc9ccd4, { mat: 'metal' });
      k.pipe(x0, 0.55, z + zEdge * 1.05, x1, DY + 0.55, z + zEdge * 1.05, 0.04, 0x9a9da6, { mat: 'metal' });
      k.lamp((x0 + x1) / 2, DY / 2 + 1.3, z + zEdge * 1.05, MAG, 0.2);
    };
    flight(-54, 4.1, 1, 1);        // heads east, top flush with the deck edge (z = 3)
    flight(54, -4.1, -1, -1);
  }

  // ------------------------------------------------------------------ open cells
  // (0,0): tagger car park
  {
    const [x0, x1] = span(0), [z0, z1] = span(0);
    k.dbox((x0 + x1) / 2, 0.014, (z0 + z1) / 2, x1 - x0, 0.028, z1 - z0, 0x303136, { mat: 'asphalt' });
    for (let i = 0; i < 6; i++) { k.dbox(x0 + 2.2 + i * 2.5, 0.034, z0 + 3.2, 0.1, 0.02, 4.6, 0xdcdfe5); }
    car(x0 + 3.4, z0 + 3.1, false, pick(CAR_COLORS)); car(x0 + 8.4, z0 + 3.1, false, pick(CAR_COLORS)); car(x0 + 11.4, z0 + 3.1, false, pick(CAR_COLORS));
    dumpster(x0 + 1.6, z1 - 3, false); dumpster(x0 + 1.6, z1 - 5.4, false, 0x3b4a6a);
    for (let i = 0; i < 3; i++) k.crate(x0 + 12 + (i % 2) * 1.1, 0, z1 - 2.4 - Math.floor(i / 2) * 0, 1.1, 0x8a6a3c);
    k.crate(x0 + 12.55, 1.1, z1 - 2.4, 1.1, 0x7a5a30, true, 0.2);
    for (let i = 0; i < 12; i++) k.cyl(x0 + 0.5 + i * 1.2, 1.0, z1 - 0.2, 0.06, 2.0, 0x4a4d55, { mat: 'metal' });   // chain-link posts
    k.dbox((x0 + x1) / 2, 1.0, z1 - 0.2, x1 - x0, 2.0, 0.03, 0x9a9da6, { mat: 'glass' });
    lampPost(x1 - 1.0, z0 + 1.2, -1.5, 1.2, 0xffb0d8);
    glow(x0 + 7, 6.5, z0 + 8, MAG, 70, 28);
    for (let i = 0; i < 4; i++) trashBag(x0 + rr(3, 12), z1 - rr(1, 2));
  }
  // (1,1): small park
  {
    const [x0, x1] = span(1), [z0, z1] = span(1);
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    k.dbox(cx, 0.012, cz, x1 - x0, 0.024, z1 - z0, 0x3d5a3a, { mat: 'grass' });
    k.dbox(cx, 0.03, cz, 1.8, 0.02, z1 - z0, 0x6d7078, { mat: 'concrete' }); k.dbox(cx, 0.03, cz, x1 - x0, 0.02, 1.8, 0x6d7078, { mat: 'concrete' });
    for (const [dx, dz] of [[-4.5, -4.5], [4.5, -4.5], [-4.5, 4.5], [4.5, 4.5], [-6, 0.5], [6.2, -1]] as const) {
      const tx = cx + dx, tz = cz + dz;
      k.box(tx, 1.4, tz, 0.5, 2.8, 0.5, 0x4a3426, { tag: 'wall', mat: 'wood', wallRun: false });
      k.cyl(tx, 1.4, tz, 0.55, 2.8, 0x4a3426, { mat: 'wood' });
      for (const [ox, oy, oz, s, c] of [[0, 3.9, 0, 3.4, 0x1f4a33], [0.8, 3.4, 0.5, 2.4, 0x255a3c], [-0.7, 3.2, -0.6, 2.6, 0x1a4030], [0, 5.0, 0, 2.2, 0x2a6a44]] as const) k.d('sphere', tx + ox, oy, tz + oz, s, s * 0.8, s, c, { mat: 'grass' });
    }
    for (const [dx, dz, a] of [[-2.6, 2.4, true], [2.6, -2.4, true], [0, -6, true], [0, 6, true]] as const) bench(cx + dx, cz + dz, a);
    // a fountain-less pond with glowing lilies
    k.dbox(cx + 4.8, 0.05, cz + 5.2, 4, 0.02, 3, 0x1b3c66, { mat: 'glass', emissive: 0x0c2a44 });
    for (let i = 0; i < 5; i++) k.cyl(cx + 3.8 + rnd() * 2, 0.07, cz + 4.3 + rnd() * 1.8, 0.4, 0.02, GRN, { emissive: 0x2a8a60, mat: 'neon' });
    for (const [dx, dz] of [[-6.5, -6.5], [6.5, 6.5], [-6.5, 6.5], [6.5, -6.5]] as const) k.lamp(cx + dx, 2.4, cz + dz, 0xffe9b0, 0.35);
    for (const [dx, dz] of [[-6.5, -6.5], [6.5, 6.5], [-6.5, 6.5], [6.5, -6.5]] as const) k.cyl(cx + dx, 1.2, cz + dz, 0.1, 2.4, 0x2a2c33, { mat: 'metal' });
    glow(cx, 4.5, cz, GRN, 55, 22);
    k.box(cx - 5.6, 0.45, cz - 1.5, 1.6, 0.9, 1.6, 0x5b5f6b, { mat: 'concrete', tag: 'platform' });   // planter
    k.dbox(cx - 5.6, 1.0, cz - 1.5, 1.4, 0.3, 1.4, 0x2c5a38, { mat: 'grass' });
  }
  // (4,1): night market
  {
    const [x0, x1] = span(4), [z0, z1] = span(1);
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    k.dbox(cx, 0.014, cz, x1 - x0, 0.028, z1 - z0, 0x4a4e57, { mat: 'tile' });
    for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) {
      const sx = x0 + 2.6 + i * 3.4, sz = z0 + 3.2 + j * 6.8;
      const col = NEON[(i + j * 2) % NEON.length]!;
      k.box(sx, 0.55, sz, 2.4, 1.1, 1.0, 0x3b2f27, { mat: 'wood', tag: 'platform' });                 // counter
      k.dbox(sx, 1.25, sz, 2.0, 0.3, 0.6, 0xd8c9a8, { mat: 'wood' });                                  // goods
      for (const dx of [-1.15, 1.15]) k.cyl(sx + dx, 1.3, sz - 0.5, 0.08, 2.6, 0x2a2c33, { mat: 'metal' });
      k.dbox(sx, 2.7, sz - 0.1, 2.8, 0.1, 1.6, col, { mat: 'concrete', pitch: 0.12 });                // awning
      k.dbox(sx, 2.55, sz - 0.9, 2.8, 0.14, 0.08, col, { emissive: col, mat: 'neon' });
      k.lamp(sx, 2.3, sz, col, 0.25);
    }
    for (let i = 0; i < 4; i++) cable(x0 + 0.6, 4.2, z0 + 2 + i * 3.6, x1 - 0.6, 4.3, z0 + 2 + i * 3.6);        // string lights
    for (let i = 0; i < 12; i++) for (let j = 0; j < 3; j++) k.lamp(x0 + 1.5 + i * 1.1, 3.9, z0 + 2 + j * 3.6 * 1.5, pick(NEON), 0.16);
    k.crate(x1 - 1.6, 0, z1 - 1.6, 1.2, 0x7a5a30); k.crate(x1 - 1.6, 1.2, z1 - 1.6, 1.0, 0x8a6a3c, true, 0.3); k.crate(x1 - 3.0, 0, z1 - 1.4, 1.1, 0x8a6a3c);
    glow(cx, 4.2, cz, ORA, 75, 26);
    for (const [dx, dz] of [[-6, -6], [6, 6]] as const) bollard(cx + dx, cz + dz);
  }
  // (2,4): basketball court
  {
    const [x0, x1] = span(2), [z0, z1] = span(4);
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    k.dbox(cx, 0.014, cz, x1 - x0, 0.028, z1 - z0, 0x2e5a6a, { mat: 'rubber' });
    k.dbox(cx, 0.034, cz, 12, 0.02, 0.1, 0xe8ecf2); k.dbox(cx, 0.034, cz, 0.1, 0.02, 12, 0xe8ecf2);
    k.dbox(cx, 0.034, cz - 6, 12, 0.02, 0.1, 0xe8ecf2); k.dbox(cx, 0.034, cz + 6, 12, 0.02, 0.1, 0xe8ecf2);
    k.dbox(cx - 6, 0.034, cz, 0.1, 0.02, 12, 0xe8ecf2); k.dbox(cx + 6, 0.034, cz, 0.1, 0.02, 12, 0xe8ecf2);
    k.cyl(cx, 0.04, cz, 3.2, 0.02, 0xe8ecf2, { emissive: 0x303844 });
    for (const s of [-1, 1]) {
      const hx = cx + s * 6.4;
      k.box(hx, 1.7, cz, 0.35, 3.4, 0.35, 0x30343c, { mat: 'metal', tag: 'wall', wallRun: false });
      k.dbox(hx - s * 0.5, 3.2, cz, 0.08, 1.1, 1.8, 0xdfe3ea, { mat: 'glass' });
      k.dbox(hx - s * 0.62, 2.95, cz, 0.5, 0.05, 0.5, ORA, { mat: 'metal' });
      k.pipe(hx, 3.1, cz, hx - s * 0.5, 3.1, cz, 0.12, 0x30343c, { mat: 'metal' });
    }
    // high fence along the open sides (deco)
    for (let i = 0; i <= 12; i++) k.cyl(x0 + i * ((x1 - x0) / 12), 1.7, z1 - 0.15, 0.07, 3.4, 0x30343c, { mat: 'metal' });
    k.dbox(cx, 1.7, z1 - 0.15, x1 - x0, 3.4, 0.03, 0x9a9da6, { mat: 'glass' });
    for (const [dx, dz] of [[-6.5, -6.5], [6.5, 6.5]] as const) { k.cyl(cx + dx, 3.5, cz + dz, 0.14, 7, 0x2a2c33, { mat: 'metal' }); k.dbox(cx + dx, 7.0, cz + dz, 0.7, 0.15, 0.4, 0xdfeaff, { emissive: 0xdfeaff, mat: 'neon' }); }
    glow(cx, 6.8, cz, 0xcfe4ff, 65, 26);
  }

  // ------------------------------------------------------------------ police yard and prison
  const PRISON_X = 24, PRISON_Z = 34;
  const prison = k.prison(PRISON_X, PRISON_Z, 0, 0xff3355, 0x2affc4);
  {
    // paved forecourt (x 7..44.7, z 7..44.7) with a blue border and hazard stripes around the cage
    k.dbox(25.8, 0.014, 25.8, 37.6, 0.028, 37.6, 0x4d525c, { mat: 'tile' });
    for (const s of [-1, 1]) {
      k.dbox(25.8, 0.034, 25.8 + s * 18.6, 37.4, 0.02, 0.3, 0x2d7bff, { emissive: 0x1a4aa0, mat: 'neon' });
      k.dbox(25.8 + s * 18.6, 0.034, 25.8, 0.3, 0.02, 37.4, 0x2d7bff, { emissive: 0x1a4aa0, mat: 'neon' });
    }
    for (let i = 0; i < 12; i++) {
      const o = -3.6 + i * 0.66;
      k.dbox(PRISON_X + o, 0.034, PRISON_Z + 3.9, 0.3, 0.02, 0.9, i % 2 ? 0x15161a : YEL);
      k.dbox(PRISON_X + o, 0.034, PRISON_Z - 3.9, 0.3, 0.02, 0.9, i % 2 ? 0x15161a : YEL);
    }
    k.dbox(PRISON_X, 0.034, PRISON_Z, 7.6, 0.02, 7.6, 0x2b1118, { mat: 'concrete' });                // dark pad under the cage
    // floodlights
    for (const [fx, fz] of [[12, 12], [38, 12], [12, 40], [38, 40]] as const) {
      k.cyl(fx, 4.5, fz, 0.22, 9, 0x2a2c33, { mat: 'metal' });
      k.dbox(fx, 9.1, fz, 1.6, 0.5, 0.9, 0xeaf2ff, { emissive: 0xeaf2ff, mat: 'neon' });
      k.dbox(fx, 8.8, fz, 1.9, 0.2, 1.2, 0x23252c, { mat: 'metal' });
    }
    glow(PRISON_X, 9, 20, 0xd8e8ff, 110, 34);
    // jersey barriers and police cars give cover without touching the switch lane
    for (const [bx, bz, ax] of [[14, 20, true], [36, 24, false], [34, 36, true], [14, 34, false], [18, 12, true]] as const)
      k.box(bx, 0.45, bz, ax ? 3 : 0.6, 0.9, ax ? 0.6 : 3, 0x8d9199, { mat: 'concrete', tag: 'platform' });
    car(14, 41.5, true, 0xe9edf5, true); car(30, 41.8, true, 0xe9edf5, true); car(36.5, 14, false, 0xe9edf5, true);
    for (const [bx, bz] of [[8.6, 8.6], [8.6, 42], [43.4, 8.6]] as const) bollard(bx, bz, 0xffffff);
    hydrant(9, 30);
  }

  // ------------------------------------------------------------------ cars, props in streets and alleys
  for (const [x, z, ax] of [
    [-28, -3.6, true], [-20, 3.6, true], [-44, 3.6, true], [14, -3.6, true], [47, 3.6, true], [-12, -3.6, true], [30, -3.6, true], [-50, -3.6, true],
    [-3.6, -46, false], [3.6, -30, false], [-3.6, -18, false], [3.6, -52, false], [3.6, 20, false], [-3.6, 47, false], [3.6, 52, false], [-3.6, 28, false],
  ] as const) car(x, z, ax, pick(CAR_COLORS));
  // alley dressing: dumpsters, crates, steam vents, bins
  for (let n = 0; n < 6; n++) for (const axisX of [true, false]) {
    const [a0, a1] = span(n);
    const c = (a0 + a1) / 2;
    void c;
  }
  const alleyProps: [number, number, boolean][] = [
    [-42.67, -34, false], [-42.67, -12, false], [-23.83, -52, false], [9.83, -50, false], [23.83, -35, false], [42.67, -16, false], [-42.67, 30, false], [-23.83, 55, false], [42.67, 52, false],
    [-52, -42.67, true], [-18, -42.67, true], [-30, -23.83, true], [30, -42.67, true], [52, -23.83, true], [-52, 23.83, true], [-16, 23.83, true], [52, 42.67, true],
  ];
  for (const [x, z, alongX] of alleyProps) {
    const o = rr(-1.2, 1.2);
    if (alongX) { dumpster(x, z + o, true, pick([0x2f5d3f, 0x3b4a6a, 0x5a3a2a])); trashBag(x + 2.2, z - 1.4); k.crate(x - 2.5, 0, z + 1.2, 1.0, 0x8a6a3c); k.crate(x - 2.5, 1.0, z + 1.2, 0.9, 0x7a5a30, true, 0.25); }
    else { dumpster(x + o, z, false, pick([0x2f5d3f, 0x3b4a6a, 0x5a3a2a])); trashBag(x - 1.4, z + 2.2); k.crate(x + 1.2, 0, z - 2.5, 1.0, 0x8a6a3c); k.crate(x + 1.2, 1.0, z - 2.5, 0.9, 0x7a5a30, true, 0.25); }
    // steam vent
    k.cyl(x + (alongX ? 4 : 1.5), 0.1, z + (alongX ? 1.5 : 4), 0.6, 0.2, 0x4a4d55, { mat: 'metal' });
    k.d('sphere', x + (alongX ? 4 : 1.5), 0.9, z + (alongX ? 1.5 : 4), 1.1, 1.6, 1.1, 0xb8c4d8, { emissive: 0x303a48 });
    // wall-mounted pipes across the alley for flavour
    k.pipe(x - (alongX ? 0 : 1.9), 3.0, z - (alongX ? 1.9 : 0), x + (alongX ? 6 : -1.9), 3.0, z + (alongX ? -1.9 : 6), 0.18, 0x5a4a3a, { mat: 'metal' });
  }
  for (const [x, z] of [[-6.4, -20], [6.4, -44], [-6.4, 36], [6.4, 20]] as const) { hydrant(x, z); }
  for (const [x, z, a] of [[-6.5, -34, false], [6.5, 34, false], [-34, 6.3, true], [20, -6.3, true]] as const) { bench(x, z, a); trashBag(x + 0.6, z + 0.6); }
  for (const [x, z] of [[-6.4, -48], [6.4, -12], [-6.4, 12], [-48, 6.3], [48, -6.3], [10, 6.3]] as const) { bollard(x, z); bollard(x + 0.0, z + 1.2); }

  // ------------------------------------------------------------------ real lights: avenues
  glow(-3, 6.5, -32, MAG, 70, 28);
  glow(-30, 6.5, 3, YEL, 60, 26);
  glow(36, 6.5, 3, CYA, 60, 26);

  return k.finish({
    id: 'neoncity', name: 'Neon City',
    skyTop: 0x090420, skyBottom: 0x5a3a8a, fog: 0x2a1f50,
    env: { sunColor: 0x8fb4ff, sunIntensity: 2.0, sunDir: [-30, 62, -38], hemiIntensity: 1.9, fogNear: 45, fogFar: 190, exposure: 1.35, stars: 400, sunDisc: true },
    spawns: [v3(-3, 0.1, -32), v3(34, 0.1, 3.5), v3(3, 0.1, 26), v3(-33, 0.1, 0.5)],
    taggerSpawn: v3(-50, 0.1, -50),
    prison,
    bounds: { min: v3(-59.1, -30, -59.1), max: v3(59.1, 40, 59.1) },
  });
}

export const NEONCITY_MAP: MapDef = build();
