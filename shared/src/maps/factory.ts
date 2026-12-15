import type { MapDef } from './types';
import { MapKit } from './kit';
import { v3 } from '../vec';

/**
 * Crazy Factory: a 120 x 120 m plant hall with three levels.
 *  ground (y 0)      machine rows, conveyor, robot cells, tank farm, boiler bank, furnace, dock with trucks, quarantine cell (prison)
 *  catwalk ring (5.4) ring + cross walkway reachable by six staircases
 *  crane gantry (10.8) overhead crane rails, two cross girders, reachable from the catwalks; gaps in the east girder need a double jump
 * Everything under `k.d*` / pipe / lamp is visual only.
 */
const YEL = 0xe0ae18, BLK = 0x16161a, RED = 0xb5342a, BLUE = 0x3a6aa0, GREEN = 0x3f8a5c, STEEL = 0x8a9097, DARK = 0x2a2d33, ORANGE = 0xff7a1a;
const hash = (i: number) => { const s = Math.sin(i * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };

function build(): MapDef {
  const k = new MapKit();

  // ---------------------------------------------------------------- shell
  k.ground(120, 120, 0x6a675f, 'concrete');
  k.perimeter(60, 60, 18, 0x8a5e4c, 'brick');

  // ---------------------------------------------------------------- helpers
  const hazardX = (x0: number, x1: number, z: number, w = 0.5, y = 0.013) => {
    const n = Math.floor((x1 - x0) / 0.6);
    for (let i = 0; i < n; i++) k.dbox(x0 + 0.3 + i * 0.6, y, z, 0.6, 0.012, w, i % 2 ? BLK : YEL);
  };
  const hazardZ = (z0: number, z1: number, x: number, w = 0.5, y = 0.013) => {
    const n = Math.floor((z1 - z0) / 0.6);
    for (let i = 0; i < n; i++) k.dbox(x, y, z0 + 0.3 + i * 0.6, w, 0.012, 0.6, i % 2 ? BLK : YEL);
  };
  const hazardRect = (x0: number, z0: number, x1: number, z1: number, w = 0.4) => {
    hazardX(x0, x1, z0, w); hazardX(x0, x1, z1, w); hazardZ(z0, z1, x0, w); hazardZ(z0, z1, x1, w);
  };
  const stain = (x: number, z: number, d: number) => k.d('cyl', x, 0.012, z, d, 0.004, d, 0x0c0c0e, { mat: 'glass' });
  const arrow = (x: number, y: number, z: number, yaw: number, color = YEL) => {
    // flat arrow sign made of an emissive shaft and two angled head bars (lies on a wall facing +z, rotated by yaw)
    k.dbox(x, y, z, 1.2, 0.18, 0.04, color, { emissive: color, mat: 'neon', yaw });
    const c = Math.cos(yaw), s = Math.sin(yaw);
    k.dbox(x + c * 0.5, y + 0.2, z - s * 0.5, 0.55, 0.14, 0.04, color, { emissive: color, mat: 'neon', yaw, roll: -0.7 });
    k.dbox(x + c * 0.5, y - 0.2, z - s * 0.5, 0.55, 0.14, 0.04, color, { emissive: color, mat: 'neon', yaw, roll: 0.7 });
  };

  /** rail along a straight edge, skipping the gap intervals (where stairs or other decks join) */
  const railSeg = (axis: 'x' | 'z', fixed: number, from: number, to: number, y: number, gaps: [number, number][]) => {
    let cur = from;
    for (const [g0, g1] of [...gaps].sort((a, b) => a[0] - b[0])) {
      if (g0 - cur > 0.8) { if (axis === 'x') k.rail(cur, y, fixed, g0, fixed); else k.rail(fixed, y, cur, fixed, g0); }
      cur = Math.max(cur, g1);
    }
    if (to - cur > 0.8) { if (axis === 'x') k.rail(cur, y, fixed, to, fixed); else k.rail(fixed, y, cur, fixed, to); }
  };

  /** walkway deck: solid slab (top at y) + rails, side beams and cross ribs. gapsA/gapsB: rail gaps on the low / high edge. */
  const deck = (x0: number, z0: number, x1: number, z1: number, y: number, gapsA: [number, number][] = [], gapsB: [number, number][] = [], rails = true) => {
    k.slab(x0, y - 0.3, z0, x1, y, z1, 0x5c6169, { mat: 'metal', grapple: true });
    const alongX = x1 - x0 >= z1 - z0;
    if (alongX) {
      k.dbox((x0 + x1) / 2, y - 0.55, z0 + 0.1, x1 - x0, 0.5, 0.18, 0x30343b, { mat: 'metal' });
      k.dbox((x0 + x1) / 2, y - 0.55, z1 - 0.1, x1 - x0, 0.5, 0.18, 0x30343b, { mat: 'metal' });
      for (let x = x0 + 2; x < x1; x += 4) k.dbox(x, y - 0.42, (z0 + z1) / 2, 0.2, 0.25, z1 - z0, 0x30343b, { mat: 'metal' });
      k.dbox((x0 + x1) / 2, y + 0.012, (z0 + z1) / 2, x1 - x0 - 0.1, 0.02, 0.1, YEL, { emissive: 0x504008 });
      if (rails) { railSeg('x', z0 + 0.12, x0, x1, y, gapsA); railSeg('x', z1 - 0.12, x0, x1, y, gapsB); }
    } else {
      k.dbox(x0 + 0.1, y - 0.55, (z0 + z1) / 2, 0.18, 0.5, z1 - z0, 0x30343b, { mat: 'metal' });
      k.dbox(x1 - 0.1, y - 0.55, (z0 + z1) / 2, 0.18, 0.5, z1 - z0, 0x30343b, { mat: 'metal' });
      for (let z = z0 + 2; z < z1; z += 4) k.dbox((x0 + x1) / 2, y - 0.42, z, x1 - x0, 0.25, 0.2, 0x30343b, { mat: 'metal' });
      k.dbox((x0 + x1) / 2, y + 0.012, (z0 + z1) / 2, 0.1, 0.02, z1 - z0 - 0.1, YEL, { emissive: 0x504008 });
      if (rails) { railSeg('z', x0 + 0.12, z0, z1, y, gapsA); railSeg('z', x1 - 0.12, z0, z1, y, gapsB); }
    }
  };

  /** staircase with handrails: foot edge at (x,z), climbing along dir (0:+x 1:-x 2:+z 3:-z) */
  const stairs = (x: number, z: number, dir: 0 | 1 | 2 | 3, n: number, baseY: number, width = 3) => {
    const rise = 0.3, run = 0.6;
    k.stairs(x, z, dir, n, width, 0x70757d, rise, run, baseY, 'metal');
    const ux = dir === 0 ? 1 : dir === 1 ? -1 : 0, uz = dir === 2 ? 1 : dir === 3 ? -1 : 0;
    const L = n * run, top = baseY + n * rise;
    for (const s of [-1, 1]) {
      const ox = -uz * s * (width / 2 - 0.06), oz = ux * s * (width / 2 - 0.06);
      k.pipe(x + ox, baseY + 1.0, z + oz, x + ux * L + ox, top + 1.0, z + uz * L + oz, 0.07, 0x30343b, { mat: 'metal' });
      k.pipe(x + ox, baseY + 0.5, z + oz, x + ux * L + ox, top + 0.5, z + uz * L + oz, 0.05, 0x30343b, { mat: 'metal' });
      for (let i = 0; i <= n; i += 3) k.cyl(x + ux * i * run + ox, baseY + i * rise + 0.5, z + uz * i * run + oz, 0.06, 1.0, 0x30343b, { mat: 'metal' });
    }
  };

  /** support column under a walkway */
  const post = (x: number, z: number, h: number) => {
    k.box(x, h / 2, z, 0.5, h, 0.5, 0x4a4f57, { mat: 'metal', tag: 'wall' });
    k.dbox(x, 0.15, z, 0.9, 0.3, 0.9, 0x26282c, { mat: 'concrete' });
    k.dbox(x, h - 0.1, z, 0.8, 0.2, 0.8, 0x26282c, { mat: 'metal' });
  };

  const machine = (x: number, z: number, w: number, d: number, h: number, color: number, seed: number) => {
    k.box(x, h / 2, z, w, h, d, color, { mat: 'metal', tag: 'wall' });
    k.dbox(x, 0.12, z, w + 0.3, 0.24, d + 0.3, 0x26282c, { mat: 'concrete' });
    for (const s of [-1, 1]) {
      const zf = z + s * (d / 2 + 0.03);
      k.dbox(x, h * 0.55, zf, w * 0.8, h * 0.45, 0.06, 0x22262b, { mat: 'metal' });
      k.dbox(x, 0.55, zf + s * 0.01, w, 0.18, 0.07, YEL, { mat: 'metal' });
      for (let i = 0; i < 3; i++) {
        k.d('cyl', x - w * 0.28 + i * w * 0.28, h * 0.75, zf + s * 0.05, 0.5, 0.08, 0.5, 0xe6e4da, { pitch: Math.PI / 2, mat: 'metal' });
        const c = [0x32ff7a, 0xffb020, 0xff3a2a][(i + seed) % 3]!;
        k.d('sphere', x - w * 0.28 + i * w * 0.28, h * 0.35, zf + s * 0.05, 0.16, 0.16, 0.16, c, { emissive: c });
      }
    }
    k.dbox(x - w * 0.2, h + 0.2, z, 1.4, 0.4, d * 0.6, 0x3a3e44, { mat: 'metal' });
    k.dbox(x + w * 0.2, h + 0.15, z, 1.0, 0.3, d * 0.5, 0x3a3e44, { mat: 'metal' });
    if (seed % 2 === 0) { k.cyl(x + w * 0.3, h + 0.8, z, 0.6, 1.6, 0x55595f, { mat: 'metal' }); }
    else { k.cyl(x, h + 0.45, z, 1.0, 0.9, 0xb0b4ba, { mat: 'metal' }); k.cyl(x, h + 1.5, z, 0.3, 1.2, 0xe6e4da, { mat: 'metal' }); } // press piston
  };

  const conveyorX = (x0: number, x1: number, z: number, w: number) => {
    k.slab(x0, 0, z - w / 2, x1, 0.9, z + w / 2, 0x26262a, { mat: 'rubber', tag: 'platform' });
    for (const s of [-1, 1]) {
      k.dbox((x0 + x1) / 2, 0.8, z + s * (w / 2 + 0.06), x1 - x0, 0.35, 0.12, 0x9aa0a6, { mat: 'metal' });
      for (let x = x0 + 1; x < x1; x += 3) k.dbox(x, 0.4, z + s * (w / 2 + 0.06), 0.18, 0.8, 0.12, 0x6c7178, { mat: 'metal' });
    }
    for (let x = x0 + 0.8; x < x1 - 0.4; x += 1.2) k.dbox(x, 0.908, z, 0.5, 0.012, w * 0.6, 0xffb020, { emissive: 0xffb020, mat: 'neon' });
    k.cyl(x0, 0.45, z, 0.9, w + 0.2, 0x40454c, { mat: 'metal', pitch: Math.PI / 2 });
    k.cyl(x1, 0.45, z, 0.9, w + 0.2, 0x40454c, { mat: 'metal', pitch: Math.PI / 2 });
  };

  const robot = (x: number, z: number, yaw: number, seed: number) => {
    k.box(x, 0.5, z, 2.4, 1.0, 2.4, 0x30343a, { mat: 'metal', tag: 'wall' });
    hazardRect(x - 2.4, z - 2.4, x + 2.4, z + 2.4, 0.25);
    const c = Math.cos(yaw), s = Math.sin(yaw);
    k.cyl(x, 1.15, z, 1.3, 0.3, 0xe0762a, { mat: 'metal' });
    const a = [x + s * 0.0, 4.0, z], j = [x - s * 1.8 * (-1) * 0 + c * 0.0, 0, 0];
    void a; void j;
    const ex = x + (-s) * 1.6, ez = z + (-c) * 1.6; // elbow forward of the base
    k.pipe(x, 1.2, z, x, 3.4, z, 0.55, 0xe0762a, { mat: 'metal' });
    k.d('sphere', x, 3.45, z, 0.8, 0.8, 0.8, 0x30343a, { mat: 'metal' });
    k.pipe(x, 3.45, z, ex, 4.2, ez, 0.45, 0xe0762a, { mat: 'metal' });
    k.d('sphere', ex, 4.2, ez, 0.6, 0.6, 0.6, 0x30343a, { mat: 'metal' });
    const wx = ex + (-s) * 1.5, wz = ez + (-c) * 1.5;
    k.pipe(ex, 4.2, ez, wx, 2.6, wz, 0.32, 0xe0762a, { mat: 'metal' });
    k.dbox(wx, 2.45, wz, 0.4, 0.3, 0.3, 0x30343a, { mat: 'metal', yaw });
    for (let i = 0; i < 5; i++) k.d('sphere', wx + (hash(seed + i) - 0.5) * 0.6, 2.2 - hash(seed + i + 9) * 0.5, wz + (hash(seed + i + 4) - 0.5) * 0.6, 0.07, 0.07, 0.07, 0xffcf6a, { emissive: 0xffcf6a }); // welding sparks
  };

  const truck = (z: number, color: number) => {
    // trailer backed into the dock (rear at x=-51), cab towards the hall
    k.box(-45, 1.9, z, 12, 3.4, 3.2, color, { mat: 'metal', tag: 'platform' });
    k.dbox(-45, 0.55, z, 12.2, 0.3, 3.4, 0x25272b, { mat: 'metal' });
    for (const s of [-1, 1]) for (const x of [-44, -42.6, -41.2]) k.d('cyl', x, 0.55, z + s * 1.55, 1.1, 0.4, 1.1, 0x141416, { pitch: Math.PI / 2, mat: 'rubber' });
    for (let x = -50; x < -40; x += 1.6) k.dbox(x, 1.9, z + 1.62, 0.1, 3.0, 0.04, 0x00000, { mat: 'metal' });
    k.box(-37.4, 1.6, z, 2.6, 3.2, 3.0, color === RED ? 0xe8e8e8 : 0xc8c8c8, { mat: 'metal', tag: 'platform' });
    k.dbox(-36.0, 2.0, z, 0.08, 1.2, 2.5, 0x7aa8c8, { mat: 'glass' });
    for (const s of [-1, 1]) { k.d('sphere', -36.1, 0.9, z + s * 1.2, 0.3, 0.3, 0.3, 0xfff2c0, { emissive: 0xfff2c0 }); k.d('cyl', -37.4, 0.55, z + s * 1.5, 1.1, 0.4, 1.1, 0x141416, { pitch: Math.PI / 2, mat: 'rubber' }); }
    k.dbox(-45, 3.65, z, 12, 0.1, 3.3, 0x25272b, { mat: 'metal' });
  };

  const fan = (x: number, y: number, z: number, axis: 'x' | 'z', dirSign: 1 | -1) => {
    if (axis === 'x') { // on a wall at fixed x, facing along x
      k.d('cyl', x, y, z, 3.4, 0.2, 3.4, 0x2e3238, { roll: Math.PI / 2, mat: 'metal' });
      k.d('cyl', x + 0.12 * dirSign, y, z, 3.0, 0.05, 3.0, 0x0e0f11, { roll: Math.PI / 2, mat: 'metal' });
      k.dbox(x + 0.18 * dirSign, y, z, 0.05, 0.25, 2.8, 0x80858c, { mat: 'metal' }); k.dbox(x + 0.18 * dirSign, y, z, 0.05, 2.8, 0.25, 0x80858c, { mat: 'metal' });
    } else {
      k.d('cyl', x, y, z, 3.4, 0.2, 3.4, 0x2e3238, { pitch: Math.PI / 2, mat: 'metal' });
      k.d('cyl', x, y, z + 0.12 * dirSign, 3.0, 0.05, 3.0, 0x0e0f11, { pitch: Math.PI / 2, mat: 'metal' });
      k.dbox(x, y, z + 0.18 * dirSign, 2.8, 0.25, 0.05, 0x80858c, { mat: 'metal' }); k.dbox(x, y, z + 0.18 * dirSign, 0.25, 2.8, 0.05, 0x80858c, { mat: 'metal' });
    }
  };

  // ---------------------------------------------------------------- hall envelope (visual)
  // wall cladding, pilasters, windows, pipe runs
  for (const [axis, fixed, sign] of [['x', -59.5, 1], ['x', 59.5, -1], ['z', -59.5, 1], ['z', 59.5, -1]] as const) {
    for (let a = -55; a <= 55; a += 10) {
      if (axis === 'x') { k.dbox(a, 9, fixed + 0.3 * sign, 0.9, 18, 0.6, 0x5b4034, { mat: 'concrete' }); }
      else { k.dbox(fixed + 0.3 * sign, 9, a, 0.6, 18, 0.9, 0x5b4034, { mat: 'concrete' }); }
    }
    // upper corrugated cladding
    if (axis === 'x') k.dbox(0, 12.5, fixed + 0.06 * sign, 119, 9, 0.12, 0x6e7378, { mat: 'metal' }); else k.dbox(fixed + 0.06 * sign, 12.5, 0, 0.12, 9, 119, 0x6e7378, { mat: 'metal' });
    if (axis === 'x') k.windows('x', fixed + 0.14 * sign, -54, 54, 14.5, 2.2, 5, 2.5, 0xbfd6e6, 0xcfe4ff, sign); else k.windows('z', fixed + 0.14 * sign, -54, 54, 14.5, 2.2, 5, 2.5, 0xbfd6e6, 0xcfe4ff, sign);
    // horizontal pipe bundles with brackets
    for (const [py, pc, pd] of [[3.6, 0xb25b2a, 0.45], [4.4, 0x3d6d8f, 0.35], [8.2, 0x8a8f96, 0.55], [9.0, 0xb0a020, 0.3]] as const) {
      const off = fixed + 0.6 * sign * 1.0 + 0.0;
      if (axis === 'x') k.pipe(-58, py, off, 58, py, off, pd, pc, { mat: 'metal' }); else k.pipe(off, py, -58, off, py, 58, pd, pc, { mat: 'metal' });
      for (let a = -55; a <= 55; a += 5) {
        if (axis === 'x') { k.dbox(a, py, off, 0.18, pd + 0.25, pd + 0.25, 0x20242a, { mat: 'metal' }); k.dbox(a, py, fixed + 0.3 * sign, 0.12, 0.12, 0.6, 0x20242a, { mat: 'metal' }); }
        else { k.dbox(off, py, a, pd + 0.25, pd + 0.25, 0.18, 0x20242a, { mat: 'metal' }); k.dbox(fixed + 0.3 * sign, py, a, 0.6, 0.12, 0.12, 0x20242a, { mat: 'metal' }); }
      }
    }
    // cable trays
    if (axis === 'x') k.dbox(0, 6.3, fixed + 0.35 * sign, 118, 0.12, 0.55, 0x2c3036, { mat: 'metal' }); else k.dbox(fixed + 0.35 * sign, 6.3, 0, 0.55, 0.12, 118, 0x2c3036, { mat: 'metal' });
  }
  // wall fans and big warning stripes near the floor
  fan(-58.6, 11, -40, 'x', 1); fan(-58.6, 11, 36, 'x', 1); fan(58.6, 11, -16, 'x', -1); fan(58.6, 11, 12, 'x', -1); fan(-20, 11, 58.6, 'z', -1); fan(24, 11, -58.6, 'z', 1);
  for (let a = -58; a < 58; a += 0.8) { k.dbox(a, 0.3, -59.42, 0.4, 0.5, 0.03, a % 1.6 < 0.8 ? YEL : BLK); k.dbox(a, 0.3, 59.42, 0.4, 0.5, 0.03, a % 1.6 < 0.8 ? YEL : BLK); }

  // ceiling: dark strips with skylight gaps, trusses and hanging fluorescents
  for (const z of [-56, -40, -24, -8, 8, 24, 40, 56]) k.dbox(0, 18.4, z, 120, 0.4, 8, 0x2b2724, { mat: 'metal' });
  for (const z of [-48, -32, -16, 0, 16, 32, 48]) k.dbox(0, 18.55, z, 118, 0.1, 6.5, 0xcfe6ff, { emissive: 0xcfe6ff, mat: 'neon' }); // skylights seen from below
  for (let x = -54; x <= 54; x += 12) {
    k.dbox(x, 17.5, 0, 0.5, 0.9, 120, 0x353a42, { mat: 'metal' });
    for (let z = -56; z < 56; z += 7) { k.pipe(x, 17.0, z, x, 18.2, z + 3.5, 0.18, 0x353a42, { mat: 'metal' }); k.pipe(x, 18.2, z + 3.5, x, 17.0, z + 7, 0.18, 0x353a42, { mat: 'metal' }); }
  }
  for (let x = -48; x <= 48; x += 24) for (let z = -48; z <= 48; z += 12) {
    k.dbox(x, 15.6, z, 4.2, 0.12, 0.35, 0xe8f2ff, { emissive: 0xe8f2ff, mat: 'neon' });
    k.dbox(x, 15.8, z, 4.4, 0.08, 0.5, 0x2a2d33, { mat: 'metal' });
    k.pipe(x - 2, 15.9, z, x - 2, 17.5, z, 0.04, 0x20242a); k.pipe(x + 2, 15.9, z, x + 2, 17.5, z, 0.04, 0x20242a);
  }

  // ---------------------------------------------------------------- floor markings, stains, lanes
  for (const z of [-31, 31]) hazardX(-56, 56, z, 0.25);
  for (const x of [-54, 54]) hazardZ(-56, 56, x, 0.25);
  for (let i = 0; i < 26; i++) stain(-50 + hash(i) * 100, -50 + hash(i + 40) * 100, 0.8 + hash(i + 80) * 2.2);
  for (let x = -55; x <= 55; x += 11) for (const z of [-32, 32]) arrow(x, 0.02, z, 0, 0xe8e8e8);
  for (let z = -52; z <= 52; z += 8) { k.dbox(-24 + (z % 3), 0.011, z, 0.15, 0.01, 3, 0xd8d8d0); k.dbox(8, 0.011, z, 0.15, 0.01, 3, 0xd8d8d0); }

  // ---------------------------------------------------------------- ASSEMBLY HALL (centre)
  [[-26, YEL], [-10, BLUE], [6, GREEN], [22, RED]].forEach(([x, c], i) => machine(x!, -24, 6, 4, 4.5, c!, i));
  [[-24, 0x7a808a], [-8, YEL], [8, BLUE], [24, GREEN]].forEach(([x, c], i) => machine(x!, -6, 6, 5, 3.5, c!, i + 5));
  conveyorX(-30, 24, 6, 2.2);
  // crates riding the conveyor
  for (const x of [-22, -12, 0, 12]) k.dbox(x, 1.3, 6, 0.9, 0.8, 1.1, 0xb98a4e, { mat: 'wood' });
  // robot cells
  robot(-6, 15, 0, 1); robot(10, 15, 0.8, 2); robot(26, 14, -0.8, 3);
  // wall-run corridor: two tall transformer banks
  k.box(-18, 4, -40, 24, 8, 2, 0x4d5560, { mat: 'metal', tag: 'wall' });
  k.box(-18, 4, -34, 24, 8, 2, 0x4d5560, { mat: 'metal', tag: 'wall' });
  for (let x = -29; x <= -7; x += 0.8) { k.dbox(x, 3.9, -38.92, 0.18, 6.6, 0.1, 0x2a2e34, { mat: 'metal' }); k.dbox(x, 3.9, -35.08, 0.18, 6.6, 0.1, 0x2a2e34, { mat: 'metal' }); }
  for (const x of [-26, -18, -10]) { k.cyl(x, 8.6, -40, 0.8, 1.2, 0xd8d8d0, { mat: 'tile' }); k.cyl(x, 8.6, -34, 0.8, 1.2, 0xd8d8d0, { mat: 'tile' }); }
  arrow(-18, 1.4, -38.9, 0); arrow(-18, 1.4, -35.1, Math.PI);
  hazardX(-30, -6, -37, 0.5);

  // ---------------------------------------------------------------- TANK FARM (south-west) + pipe rack
  [[-28, 0x9aa2a8], [-20, 0x8a6a4a], [-12, 0x9aa2a8]].forEach(([x, c], i) => {
    k.tank(x!, 0, 36, 5, 9, c!, true, 'metal');
    k.d('sphere', x!, 9.0, 36, 5.0, 2.2, 5.0, c!, { mat: 'metal' });
    for (let h = 0.6; h < 8.5; h += 0.45) k.dbox(x! + 2.55, h, 36 + 1.2 * ((i % 2) ? -1 : 1), 0.08, 0.06, 0.7, 0x20242a, { mat: 'metal' }); // ladder rungs
    k.d('cyl', x!, 3.0, 33.45, 0.8, 0.06, 0.8, 0x7ad8ff, { pitch: Math.PI / 2, emissive: 0x7ad8ff, mat: 'neon' }); // glowing sight glass
    k.pipe(x!, 9.8, 36, x!, 17.6, 36, 0.5, 0x8a8f96, { mat: 'metal' });
    k.pipe(x!, 1.2, 33.4, x!, 1.2, 30, 0.3, 0xb25b2a, { mat: 'metal' });
  });
  k.pipe(-30, 1.2, 30, -10, 1.2, 30, 0.3, 0xb25b2a, { mat: 'metal' });
  k.pipe(-30, 1.7, 30, -10, 1.7, 30, 0.22, 0x3d6d8f, { mat: 'metal' });
  hazardRect(-31, 33, -9, 39, 0.3);
  // crate stacks
  k.crate(0, 0, 30, 1.4, 0xb98a4e); k.crate(1.6, 0, 30.4, 1.2, 0xa87a40); k.crate(0.6, 1.4, 30.1, 1.2, 0xc09050, true, 0.3); k.crate(-14, 0, 24, 1.3, 0xb98a4e, true, 0.4);
  k.crate(28, 0, -22, 1.4, 0xa87a40); k.crate(29.6, 0, -22.3, 1.2, 0xb98a4e); k.crate(28.8, 1.4, -22, 1.1, 0xc09050);

  // ---------------------------------------------------------------- LOADING DOCK (west)
  k.slab(-59.5, 0, -24, -51, 1.2, 36, 0x7a776f, { mat: 'concrete' });
  for (const z of [-12, 8, 28]) { truck(z, z === 8 ? RED : 0x4f7aa8); k.dbox(-51.1, 0.8, z, 0.3, 0.5, 3.4, YEL, { mat: 'rubber' }); }
  for (let z = -22; z <= 34; z += 4) { k.dbox(-59.35, 3.2, z, 0.2, 3.6, 3.2, 0x8c9096, { mat: 'metal' }); for (let h = 1.7; h < 4.9; h += 0.35) k.dbox(-59.2, h, z, 0.05, 0.05, 3.2, 0x5a5e64, { mat: 'metal' }); }
  hazardZ(-24, 36, -51.4, 0.35, 1.213);
  k.crate(-56, 1.2, -20, 1.3, 0xb98a4e); k.crate(-54.4, 1.2, -20.3, 1.1, 0xa87a40); k.crate(-56, 1.2, 33, 1.3, 0xb98a4e); k.crate(-57.2, 1.2, 14, 1.2, 0xc09050);
  stairs(-48.6, -2, 1, 4, 0, 3); stairs(-48.6, 18, 1, 4, 0, 3);
  k.stairs(-55, -26.4, 2, 4, 3, 0x70757d, 0.3, 0.6, 0, 'metal');
  // forklift
  k.box(-30, 1.1, 22, 1.6, 2.2, 2.8, 0xe0ae18, { mat: 'metal', tag: 'platform' });
  k.dbox(-30, 1.7, 20.2, 1.3, 0.05, 0.9, 0x7aa8c8, { mat: 'glass' }); k.dbox(-30, 2.3, 22.2, 1.5, 0.08, 1.4, DARK, { mat: 'metal' });
  for (const x of [-30.5, -29.5]) { k.dbox(x, 0.3, 19.6, 0.12, 0.08, 1.5, DARK, { mat: 'metal' }); k.dbox(x, 1.4, 20.4, 0.12, 2.6, 0.12, DARK, { mat: 'metal' }); }
  k.lamp(-30, 2.55, 22, 0xffa020, 0.25);

  // ---------------------------------------------------------------- CONTROL TOWER (north-west)
  k.slab(-59, 5.1, -59, -39.5, 5.4, -43.5, 0x5c6169, { mat: 'metal' });
  k.dbox(-49.25, 5.43, -51.25, 19, 0.02, 15, 0xd8dadc, { mat: 'tile' });
  k.room(-58.2, -58.2, -40.5, -44.8, 5.4, 3.6, 0.4, 0xb8bcc0, 'tile', [[3, -52, 2.4], [1, -50, 2.4]], 3.0);
  k.slab(-58.4, 9.0, -58.4, -40.3, 9.3, -44.6, 0x4a4f57, { mat: 'metal' });
  k.windows('x', -44.55, -57.5, -41, 7.1, 1.6, 2.4, 0.5, 0x9ec8e0, 0, 1);
  k.windows('z', -40.25, -57.5, -54, 7.1, 1.6, 2.4, 0.5, 0x9ec8e0, 0, 1);
  k.windows('z', -40.25, -50, -45.5, 7.1, 1.6, 2.4, 0.5, 0x9ec8e0, 0, 1);
  for (const [cx, cz] of [[-56, -57], [-52.5, -57], [-49, -57], [-45.5, -57]] as const) {
    k.slab(cx - 1.3, 5.4, cz - 0.5, cx + 1.3, 6.3, cz + 0.5, 0x3a3f46, { mat: 'metal' });
    k.dbox(cx, 6.75, cz + 0.1, 2.0, 0.9, 0.08, 0x35c0ff, { emissive: 0x35c0ff, mat: 'neon', pitch: -0.35 });
    k.dbox(cx, 6.35, cz + 0.35, 1.8, 0.04, 0.3, 0x15171a, { mat: 'metal' });
    k.cyl(cx, 5.85, cz + 1.4, 0.5, 0.9, 0x20242a, { mat: 'rubber' }); k.cyl(cx, 6.4, cz + 1.4, 0.6, 0.12, 0x20242a, { mat: 'rubber' });
  }
  k.slab(-49, 5.4, -52.5, -46, 6.2, -51.5, 0x6a4a30, { mat: 'wood' }); // table with a map on it
  k.dbox(-47.5, 6.22, -52, 2.6, 0.02, 0.8, 0x7ab0d0, { emissive: 0x2a5a78, mat: 'neon' });
  for (const [x, z] of [[-58, -58], [-41, -58], [-58, -45], [-41, -45]] as const) post(x, z, 5.1);
  k.lamp(-50, 8.7, -51, 0xcfe4ff, 0.5);
  stairs(-29.1, -52, 1, 18, 0, 3);
  k.dbox(-45, 9.5, -57.5, 4, 0.9, 0.2, 0xff3a2a, { emissive: 0xff3a2a, mat: 'neon' }); // beacon bar on the roof

  // ---------------------------------------------------------------- FURNACE ROOM (north-east)
  k.box(46, 4.5, -45, 14, 9, 10, 0x6a4a3e, { mat: 'brick', tag: 'wall' });
  k.dbox(46, 2.2, -39.92, 5.0, 2.8, 0.14, 0x1a1210, { mat: 'metal' });
  k.dbox(46, 2.0, -39.82, 4.2, 2.0, 0.1, ORANGE, { emissive: 0xff6a1a, mat: 'neon' });
  for (const x of [40.5, 51.5]) { k.dbox(x, 3.0, -39.92, 1.2, 1.0, 0.12, 0x1a1210, { mat: 'metal' }); k.dbox(x, 3.0, -39.84, 0.9, 0.7, 0.08, 0xff9a40, { emissive: 0xff7a20, mat: 'neon' }); }
  for (const x of [39.2, 52.8]) for (const z of [-48.5, -41.5]) k.dbox(x, 4.5, z, 0.3, 9.4, 0.5, 0x2a2e34, { mat: 'metal' });
  k.cyl(50, 19, -46, 4, 20, 0x5a3e34, { mat: 'brick' }); k.cyl(50, 29.5, -46, 4.6, 1.2, 0x2a2e34, { mat: 'metal' });
  k.cyl(41, 7, -45, 2.2, 14, 0x777c82, { mat: 'metal' });
  k.pipe(41, 13, -45, 50, 13, -46, 1.2, 0x777c82, { mat: 'metal' });
  // molten trough in front (grating, walkable, glowing)
  k.dbox(46, 0.03, -37, 11, 0.04, 1.6, ORANGE, { emissive: 0xff5a10, mat: 'neon' });
  for (let x = 40.8; x < 51.4; x += 0.5) k.dbox(x, 0.075, -37, 0.12, 0.05, 1.6, 0x15171a, { mat: 'metal' });
  hazardX(39.5, 52.5, -35.2, 0.4); hazardX(39.5, 52.5, -38.8, 0.4);
  // ingot cart, hoppers
  k.box(36, 0.9, -42, 2, 1.8, 3, 0x40454c, { mat: 'metal', tag: 'platform' }); k.dbox(36, 1.85, -42, 1.7, 0.1, 2.7, ORANGE, { emissive: 0xff5a10, mat: 'neon' });
  k.box(55, 2.5, -36, 3, 5, 3, 0x5a5e66, { mat: 'metal', tag: 'wall' }); k.d('cone', 55, 5.9, -36, 3, 1.8, 3, 0x5a5e66, { mat: 'metal' });
  k.dbox(46, 11, -45, 6, 0.2, 0.2, 0x2a2e34, { mat: 'metal' });
  k.d('cone', 43, 10.6, -39.7, 1.5, 3.2, 1.5, 0xffffff, { mat: 'glass' }); // steam plume
  k.d('cone', 49, 11.6, -39.7, 1.2, 2.6, 1.2, 0xffffff, { mat: 'glass' });
  k.light(46, 3.5, -36, 0xff6a1a, 160, 36); k.light(46, 9, -44, 0xff8a3a, 90, 30);

  // ---------------------------------------------------------------- BOILER BANK (east) + prison
  for (const z of [26, 34, 42, 50]) {
    k.tank(55, 0, z, 6, 10, 0x7a2f27, true, 'metal');
    k.d('sphere', 55, 10, z, 6, 2.6, 6, 0x7a2f27, { mat: 'metal' });
    k.cyl(55, 11, z, 1.2, 1.4, 0x40454c, { mat: 'metal' });
    k.dbox(51.9, 3.2, z, 0.12, 1.6, 1.6, 0x20242a, { mat: 'metal' });
    k.d('cyl', 51.82, 3.4, z, 0.9, 0.08, 0.9, 0xe6e4da, { roll: Math.PI / 2, mat: 'metal' });
    k.d('sphere', 51.75, 2.7, z, 0.2, 0.2, 0.2, 0xff3a2a, { emissive: 0xff3a2a });
    k.pipe(55, 11.7, z, 55, 17.6, z, 0.6, 0x8a8f96, { mat: 'metal' });
    k.pipe(55, 1.5, z + 3, 55, 1.5, z + 5, 0.4, 0xb25b2a, { mat: 'metal' });
  }
  k.pipe(51.5, 6, 24, 51.5, 6, 52, 0.5, 0xb0a020, { mat: 'metal' });
  const prison = k.prison(42, 40, 0);
  hazardRect(36, 26.5, 48, 45, 0.5);
  for (const [bx, bz] of [[36, 26.5], [48, 26.5], [36, 45], [48, 45]] as const) { k.cyl(bx, 0.55, bz, 0.4, 1.1, YEL, { mat: 'metal' }); k.lamp(bx, 1.2, bz, 0xff3a2a, 0.28); }
  k.dbox(42, 6.6, 32.4, 8, 1.3, 0.2, 0x701018, { emissive: 0xc01a2a, mat: 'neon' });   // QUARANTINE sign panel
  for (let i = 0; i < 7; i++) k.dbox(38.8 + i * 1.07, 6.6, 32.26, 0.5, 1.0, 0.05, i % 2 ? BLK : YEL, { mat: 'metal' });
  k.pipe(38, 0, 32.4, 38, 6.6, 32.4, 0.25, DARK, { mat: 'metal' }); k.pipe(46, 0, 32.4, 46, 6.6, 32.4, 0.25, DARK, { mat: 'metal' });

  // ---------------------------------------------------------------- CATWALK RING + CROSSING (y 5.4)
  const Y1 = 5.4;
  deck(-39.5, -16.5, 52, -13.5, Y1, [[-39.5, -36.5], [28.5, 31.5]], [[-39.5, -36.5], [28.5, 31.5], [39.2, 50]]);                 // C1 (z=-15)
  deck(28.5, -48.5, 31.5, 47.5, Y1, [[-48.5, -45.5], [-16.5, -13.5], [44.5, 47.5]], [[-48.5, -45.5], [-16.5, -13.5], [9.2, 20], [44.5, 47.5]]); // C2 (x=30)
  deck(-39.5, 44.5, 31.5, 47.5, Y1, [[-39.5, -36.5], [9.2, 20], [28.5, 31.5]], [[-39.5, -36.5], [-34, -23.2], [28.5, 31.5]]);        // C3 (z=46)
  deck(-39.5, -46, -36.5, 47.5, Y1, [[-16.5, -13.5], [-46, -44], [44.5, 47.5]], [[-16.5, -13.5], [14, 24.8], [-48.5, -45.5], [44.5, 47.5]]); // C4 (x=-38)
  deck(-39.5, -48.5, 31.5, -45.5, Y1, [[-20, -9.2], [-39.5, -36.5], [28.5, 31.5]], [[-39.5, -36.5], [28.5, 31.5]]);                 // C5 (z=-47)
  stairs(-34, 49, 0, 18, 0); stairs(33, 20, 3, 18, 0); stairs(-35, 14, 2, 18, 0); stairs(-20, -50, 0, 18, 0); stairs(50, -12, 1, 18, 0);
  // supports
  for (let x = -32; x <= 48; x += 12) post(x, -16.8, Y1 - 0.3);
  for (let z = -40; z <= 40; z += 12) post(28.2, z, Y1 - 0.3);
  for (let x = -32; x <= 20; x += 12) post(x, 44.3, Y1 - 0.3);
  for (let z = -40; z <= 40; z += 12) post(-39.7, z, Y1 - 0.3);
  for (let x = -30; x <= 24; x += 12) post(x, -48.7, Y1 - 0.3);

  // ---------------------------------------------------------------- CRANE GANTRY (y 10.8)
  const Y2 = 10.8;
  deck(-50, -28.2, 50, -25.8, Y2, [], [[-19.2, -16.8]]);                                                         // G1 (z=-27)
  deck(-50, 24.8, 50, 27.2, Y2, [[6.8, 9.2]], []);                                                                 // G2 (z=26)
  deck(-51.2, -28.2, -48.8, 27.2, Y2, [], []);                                                                    // GW (x=-50)
  deck(48.8, -28.2, 51.2, -2, Y2, [], []);                                                                        // GE north half
  deck(48.8, 2, 51.2, 27.2, Y2, [], []);                                                                          // GE south half (4 m gap between: double jump)
  deck(-19.2, -28.2, -16.8, -16.5, Y2, [], []);                                                                   // GX1
  deck(6.8, 24.8, 9.2, 44.5, Y2, [], []);                                                                         // GX2
  stairs(-30, -18, 0, 18, Y1); stairs(20, 43, 1, 18, Y1);
  for (const x of [-44, -30, -6, 6, 20, 34, 46]) post(x, -28.5, Y2 - 0.3);
  for (const x of [-44, -30, -14, 20, 36]) post(x, 27.5, Y2 - 0.3);
  for (const z of [-20, -8, 14, 24]) { post(-51.9, z, Y2 - 0.3); }
  for (const z of [-20, -10, 14, 24]) post(51.9, z, Y2 - 0.3);
  post(8, 36, Y2 - 0.3);
  // overhead travelling crane across the gantries
  k.dbox(0, 12.2, 0, 1.2, 0.9, 58, 0xe0ae18, { mat: 'metal' });
  for (const z of [-27, 26]) { k.dbox(0, 11.9, z, 3.2, 0.6, 2.4, DARK, { mat: 'metal' }); for (const x of [-1.2, 1.2]) k.cyl(x, 11.5, z, 0.7, 0.3, 0x15171a, { roll: Math.PI / 2, mat: 'metal' }); }
  k.dbox(0, 11.55, 2, 2.4, 0.8, 2.6, 0x40454c, { mat: 'metal' });
  k.pipe(0, 11.1, 2, 0, 8.0, 2, 0.1, 0x40454c, { mat: 'metal' });
  k.dbox(0, 7.7, 2, 0.9, 0.5, 0.7, YEL, { mat: 'metal' });
  k.d('cone', 0, 7.2, 2, 0.5, 0.7, 0.5, 0x8a8f96, { mat: 'metal', roll: Math.PI });
  for (const x of [-48, 0, 48]) { k.dbox(x, 11.55, -27, 0.5, 0.6, 2.4, 0xe0ae18, { mat: 'metal' }); }
  // rail-mounted warning lights
  for (const [x, z] of [[-48, -27], [48, 26], [-48, 26], [0, 12]] as const) k.lamp(x, 12.4, z, 0xffa020, 0.3, false);

  // ---------------------------------------------------------------- hanging lamps over the aisles + fixtures
  for (const [x, z] of [[-20, -15], [0, -15], [20, -15], [-20, 15], [0, 20], [20, 20], [-40, 0], [40, -20], [40, 10]] as const) {
    k.pipe(x, 17.5, z, x, 14.0, z, 0.05, 0x20242a);
    k.d('cone', x, 13.7, z, 1.6, 0.8, 1.6, 0x2f6f5a, { mat: 'metal' });
    k.d('sphere', x, 13.35, z, 0.4, 0.3, 0.4, 0xfff2c0, { emissive: 0xfff2c0 });
  }
  // steam vents + sparks + warning beacons
  for (const [x, z] of [[-3, -30], [14, 20], [-44, 20]] as const) { k.cyl(x, 0.25, z, 0.8, 0.5, 0x40454c, { mat: 'metal' }); k.d('cone', x, 2.0, z, 1.4, 3.2, 1.4, 0xffffff, { mat: 'glass' }); }
  for (const [x, z] of [[-30, -28], [30, -26], [-30, 28], [52, 22]] as const) k.lamp(x, 3.2, z, 0xff3a2a, 0.3);

  // ---------------------------------------------------------------- real lights (prison adds 2)
  k.light(-10, 15, -10, 0xcfe4ff, 160, 44); k.light(12, 15, 12, 0xcfe4ff, 160, 44); k.light(-24, 15, 22, 0xcfe4ff, 130, 40);
  k.light(24, 15, -22, 0xcfe4ff, 130, 40); k.light(-50, 6, 8, 0xffb060, 90, 34);
  k.light(-50, 8, -52, 0xcfe4ff, 50, 22); k.light(52, 8, 40, 0xffa050, 70, 34); k.light(0, 8, -30, 0xffb060, 70, 30);

  return k.finish({
    id: 'factory', name: 'Crazy Factory', skyTop: 0x9aa0ac, skyBottom: 0xa8927a, fog: 0x4a4038,
    spawns: [v3(-24, 0.1, 18), v3(-43, 0.1, -2), v3(-50, 0.1, -52), v3(10, 0.1, 34)],
    taggerSpawn: v3(35, 0.1, -52),
    prison,
    bounds: { min: v3(-59.1, -30, -59.1), max: v3(59.1, 40, 59.1) },
    env: { sunDir: [20, 90, 10], sunColor: 0xffe2b8, sunIntensity: 2.4, hemiIntensity: 2.8, fogNear: 45, fogFar: 190, exposure: 1.3 },
  });
}
export const FACTORY_MAP: MapDef = build();
