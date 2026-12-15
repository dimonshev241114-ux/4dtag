import type { MapDef } from './types';
import { MapKit } from './kit';
import { v3 } from '../vec';

/**
 * Sky Islands: a bright daytime archipelago of floating rock islands joined by rope-and-plank bridges, gap jumps and a few
 * grapple-only perches. A shallow lagoon deck far below catches anyone who falls; four long stone staircases lead back up.
 *
 *   C   central temple island (y 10)         NN  ruin pavilion (y 10)       N  tagger cliff fort (y 14)
 *   P   prison arena, ruin ring (y 9)        W   wall-run canyon (y 4)      E  waterfall + rock pillars (y 8)
 *   S1  runner start (y 0)   R rest islet (y 2)   S2  windmill, runner start (y 4)   U  sky shrine (y 26, grapple/double jump only)
 */
function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

function build(): MapDef {
  const k = new MapKit();
  const R = rng(5150);
  const rr = (a: number, b: number) => a + (b - a) * R();
  const pick = <T,>(a: T[]) => a[Math.floor(R() * a.length)]!;

  const SEA = -8;                       // top of the lagoon deck
  const GRASS = 0xb4dc78, SOIL = 0x8a6a4a, STONE = 0xcfc4a6, STONE_D = 0xa89d84, ROCKS = [0xb3a893, 0xa69d8a, 0xbdb3a0, 0x9d9384];
  const LEAF = [0x4f9d3f, 0x5fb046, 0x3f8a3a, 0x6bbd4e, 0x4a9446];
  const WOOD = 0x9c6d3d, WOOD_D = 0x6e4a28, ROPE = 0x8b6c3f;

  // keep-out circles for random scatter (bridge heads, spawns, stairs, temple)
  const keep: [number, number, number][] = [];
  const blocked = (x: number, z: number, pad = 0) => keep.some(([a, b, r]) => Math.hypot(x - a, z - b) < r + pad);

  // ---------------------------------------------------------------- lagoon (catch layer)
  k.slab(-61, SEA - 2, -61, 61, SEA, 61, 0xe6d6a8, { tag: 'floor', mat: 'sand' });
  k.dbox(0, SEA + 0.2, 0, 122, 0.06, 122, 0x4fb6dd, { mat: 'glass' });
  k.dbox(0, SEA + 0.04, 0, 122, 0.04, 122, 0xc9e9ef, { mat: 'neon' });
  // sand bars, reefs and sea stacks on the lagoon floor (deco only, kept away from the stair feet)
  for (let i = 0; i < 70; i++) {
    const x = rr(-56, 56), z = rr(-56, 56);
    if ((z > 40 && x > -12 && x < 22) || (z > 10 && x > 50) || (x < -50 && z > -12)) continue;
    const s = rr(0.8, 3.2);
    k.d('sphere', x, SEA + s * 0.2, z, s * 1.8, s * 1.1, s * 1.5, pick(ROCKS), { mat: 'rock' });
  }
  for (let i = 0; i < 26; i++) {
    const x = rr(-56, 56), z = rr(-56, 56);
    if ((z > 40 && x > -12 && x < 22) || (z > 10 && x > 50) || (x < -50 && z > -12)) continue;
    const h = rr(2.5, 6), w = rr(1.2, 2.6);
    k.d('cone', x, SEA + h / 2 - 0.2, z, w, h, w, pick(ROCKS), { mat: 'rock' });
  }

  // ---------------------------------------------------------------- helpers
  /** island = union of rects at top height `y`; collider cap + lots of visual-only rock underneath */
  function island(rects: [number, number, number, number][], y: number, o: { depth?: number; grass?: number } = {}) {
    for (const [a, b, c, d] of rects) k.slab(a, y - 0.6, b, c, y, d, o.grass ?? GRASS, { mat: 'grass' });
    const [x0, z0, x1, z1] = rects[0]!;
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, hx = (x1 - x0) / 2, hz = (z1 - z0) / 2;
    const depth = o.depth ?? Math.min(15, Math.max(6, y + 6));
    for (const [a, b, c, d] of rects) k.dbox((a + c) / 2, y - 0.6 - 0.65, (b + d) / 2, c - a - 0.25, 1.3, d - b - 0.25, SOIL, { mat: 'sand' });
    // stacked, shrinking rock layers
    let yy = y - 1.9;
    const layers: [number, number][] = [[0.9, 0.22], [0.72, 0.26], [0.52, 0.24], [0.32, 0.2]];
    for (const [s, f] of layers) {
      const t = depth * f;
      k.dbox(cx + rr(-1, 1) * hx * 0.06, yy - t / 2, cz + rr(-1, 1) * hz * 0.06, 2 * hx * s, t, 2 * hz * s, pick(ROCKS), { mat: 'rock' });
      yy -= t;
    }
    const cone = depth * 0.3;
    k.d('cone', cx, yy - cone / 2 + 0.5, cz, Math.min(hx, hz) * 0.7, cone, Math.min(hx, hz) * 0.7, ROCKS[1]!, { mat: 'rock', pitch: Math.PI });
    // hanging stalactites, vines and rim boulders on the outline of the main rect
    const n = Math.round((hx * hz) / 9);
    for (let i = 0; i < n; i++) {
      const ang = R() * 6.283, s = rr(0.55, 0.9), hh = rr(2, 6), d = rr(0.6, 1.8);
      k.d('cone', cx + Math.cos(ang) * hx * s, y - 2.2 - rr(0, depth * 0.35) - hh / 2, cz + Math.sin(ang) * hz * s, d, hh, d, pick(ROCKS), { mat: 'rock', pitch: Math.PI });
    }
    const per = 2 * (hx + hz) * 2;
    for (let i = 0; i < per / 3.2; i++) {
      const t = R() * 4, along = R();
      let x: number, z: number;
      if (t < 1) { x = x0 + 2 * hx * along; z = z0 - 0.05; } else if (t < 2) { x = x0 + 2 * hx * along; z = z1 + 0.05; } else if (t < 3) { x = x0 - 0.05; z = z0 + 2 * hz * along; } else { x = x1 + 0.05; z = z0 + 2 * hz * along; }
      if (blocked(x, z, 1.2)) continue;
      const hh = rr(2, 6);
      k.pipe(x, y - 0.55, z, x + rr(-0.15, 0.15), y - 0.55 - hh, z + rr(-0.15, 0.15), 0.07, pick([0x2f6f2c, 0x3f8a3a, 0x4a9446]), { mat: 'grass' });
      if (R() < 0.35) k.d('sphere', x, y - 0.6, z, rr(1, 2), rr(1.1, 1.9), rr(1, 2), pick(ROCKS), { mat: 'rock' });
    }
  }

  /** a grassy surface scatter: tufts, flowers, bushes, rocks, trees on the main rect, outside keep-out circles */
  function scatter(rect: [number, number, number, number], y: number, c: { trees?: number; bushes?: number; flowers?: number; tufts?: number; rocks?: number; cherry?: number } = {}) {
    const [x0, z0, x1, z1] = rect;
    const spot = (inset: number, pad = 0) => { for (let t = 0; t < 30; t++) { const x = rr(x0 + inset, x1 - inset), z = rr(z0 + inset, z1 - inset); if (!blocked(x, z, pad)) return [x, z] as const; } return null; };
    for (let i = 0; i < (c.tufts ?? 60); i++) { const p = spot(0.6, 0.5); if (p) { const h = rr(0.25, 0.6); k.d('cone', p[0], y + h / 2, p[1], rr(0.18, 0.34), h, rr(0.18, 0.34), pick(LEAF), { mat: 'grass' }); } }
    for (let i = 0; i < (c.flowers ?? 40); i++) {
      const p = spot(0.8, 0.5); if (!p) continue;
      const col = pick([0xffffff, 0xffd84a, 0xff7fb0, 0xb48cff, 0xff8a4a]);
      for (let j = 0; j < 4; j++) { const x = p[0] + rr(-0.5, 0.5), z = p[1] + rr(-0.5, 0.5); k.d('cyl', x, y + 0.18, z, 0.03, 0.36, 0.03, 0x3f8a3a, { mat: 'grass' }); k.d('sphere', x, y + 0.4, z, 0.16, 0.12, 0.16, col, { mat: 'neon' }); }
    }
    for (let i = 0; i < (c.bushes ?? 8); i++) { const p = spot(1.2, 1.2); if (p) { const s = rr(0.9, 1.7); k.d('sphere', p[0], y + s * 0.3, p[1], s * 1.4, s * 0.8, s * 1.2, pick(LEAF), { mat: 'grass' }); if (R() < 0.4) k.d('sphere', p[0] + 0.3, y + s * 0.5, p[1] + 0.2, s * 0.6, s * 0.5, s * 0.6, pick([0xff6f91, 0xffd84a, 0xffffff]), { mat: 'neon' }); } }
    for (let i = 0; i < (c.rocks ?? 6); i++) { const p = spot(1.2, 1.5); if (p) { const s = rr(0.6, 1.6); k.d('sphere', p[0], y + s * 0.25, p[1], s * 1.4, s * 0.7, s * 1.1, pick(ROCKS), { mat: 'rock' }); } }
    for (let i = 0; i < (c.trees ?? 5); i++) { const p = spot(1.8, 2.2); if (p) tree(p[0], y, p[1], rr(0.8, 1.4), pick(LEAF), false); }
    for (let i = 0; i < (c.cherry ?? 0); i++) { const p = spot(2, 2.5); if (p) tree(p[0], y, p[1], rr(0.9, 1.3), pick([0xf6a6c8, 0xf48fb8, 0xffc1d9]), false); }
  }

  function tree(x: number, y: number, z: number, s: number, leaf: number, solid: boolean) {
    const h = 3.6 * s;
    k.d('cyl', x, y + h / 2, z, 0.5 * s, h, 0.5 * s, 0x6b4a2b, { mat: 'wood' });
    k.d('cyl', x, y + 0.25 * s, z, 0.8 * s, 0.5 * s, 0.8 * s, 0x6b4a2b, { mat: 'wood' });
    k.d('sphere', x, y + h + 0.7 * s, z, 3.2 * s, 2.6 * s, 3.2 * s, leaf, { mat: 'grass' });
    k.d('sphere', x + 0.9 * s, y + h + 0.1 * s, z + 0.4 * s, 2.2 * s, 1.8 * s, 2.2 * s, leaf, { mat: 'grass' });
    k.d('sphere', x - 0.8 * s, y + h + 0.3 * s, z - 0.5 * s, 2.3 * s, 1.9 * s, 2.3 * s, leaf, { mat: 'grass' });
    if (solid) k.box(x, y + h / 2, z, 0.42 * s * 1.2, h, 0.42 * s * 1.2, 0x6b4a2b, { tag: 'wall', mat: 'wood', wallRun: false });
  }

  /** Planked rope bridge between (a..b) along `axis` at `fixed`, rising from y0 to y1. Every plank is a collider, steps <= 0.35 m. */
  function bridge(axis: 'x' | 'z', a: number, b: number, fixed: number, y0: number, y1: number, w = 3) {
    const len = Math.abs(b - a), n = Math.max(Math.ceil(len / 1.3), Math.ceil(Math.abs(y1 - y0) / 0.34));
    if (Math.abs(y1 - y0) / n > 0.35) throw new Error('bridge too steep');
    const dir = Math.sign(b - a), pl = len / n;
    const at = (t: number) => ({ u: a + dir * len * t, y: y0 + (y1 - y0) * t });
    for (let i = 0; i < n; i++) {
      const c = at((i + 0.5) / n), top = c.y + (y1 - y0) / n * 0 - 0.0;
      const col = pick([WOOD, 0xa87848, 0x8e6236]);
      if (axis === 'x') k.slab(c.u - pl / 2 + 0.02, top - 0.28, fixed - w / 2, c.u + pl / 2 - 0.02, top, fixed + w / 2, col, { mat: 'wood' });
      else k.slab(fixed - w / 2, top - 0.28, c.u - pl / 2 + 0.02, fixed + w / 2, top, c.u + pl / 2 - 0.02, col, { mat: 'wood' });
    }
    // beams, posts and ropes (deco)
    const P = (t: number, side: number, h: number) => { const q = at(t); return axis === 'x' ? [q.u, q.y + h, fixed + side * (w / 2 + 0.12)] as const : [fixed + side * (w / 2 + 0.12), q.y + h, q.u] as const; };
    for (const side of [-1, 1]) {
      const s0 = P(0, side, -0.5), s1 = P(1, side, -0.5);
      k.pipe(s0[0], s0[1], s0[2], s1[0], s1[1], s1[2], 0.3, WOOD_D, { mat: 'wood' });
      const posts = Math.max(2, Math.round(len / 4) + 1);
      let prev: readonly [number, number, number] | null = null, prevLow: readonly [number, number, number] | null = null;
      for (let i = 0; i < posts; i++) {
        const t = i / (posts - 1), lo = P(t, side, 0), hi = P(t, side, 1.15);
        k.pipe(lo[0], lo[1] - 0.2, lo[2], hi[0], hi[1] + 0.1, hi[2], 0.16, WOOD_D, { mat: 'wood' });
        k.d('sphere', hi[0], hi[1] + 0.14, hi[2], 0.24, 0.24, 0.24, 0xd9c48a, { mat: 'wood' });
        if (prev && prevLow) {
          const sag = -0.14, m1 = [(prev[0] + hi[0]) / 2, (prev[1] + hi[1]) / 2 + sag, (prev[2] + hi[2]) / 2] as const, m2 = [(prevLow[0] + lo[0]) / 2, (prevLow[1] + lo[1]) / 2 + 0.45 + sag, (prevLow[2] + lo[2]) / 2] as const;
          k.pipe(prev[0], prev[1], prev[2], m1[0], m1[1], m1[2], 0.07, ROPE, { mat: 'wood' }); k.pipe(m1[0], m1[1], m1[2], hi[0], hi[1], hi[2], 0.07, ROPE, { mat: 'wood' });
          const pl2 = [prevLow[0], prevLow[1] + 0.45, prevLow[2]] as const;
          k.pipe(pl2[0], pl2[1], pl2[2], m2[0], m2[1], m2[2], 0.05, ROPE, { mat: 'wood' }); k.pipe(m2[0], m2[1], m2[2], lo[0], lo[1] + 0.45, lo[2], 0.05, ROPE, { mat: 'wood' });
        }
        prev = hi; prevLow = lo;
      }
    }
    const e0 = axis === 'x' ? [a, fixed] : [fixed, a], e1 = axis === 'x' ? [b, fixed] : [fixed, b];
    keep.push([e0[0]!, e0[1]!, 4], [e1[0]!, e1[1]!, 4]);
  }

  /** straight staircase. Highest step meets the island edge at `edge`; steps run away from it along `dir` (as seen from the foot: dir is the walking-up direction). */
  function climb(edge: number, fixed: number, up: 0 | 1 | 2 | 3, topY: number, baseY: number, width: number, color = STONE) {
    const n = Math.ceil((topY - baseY) / 0.3), rise = (topY - baseY) / n, run = 0.55;
    const start = up === 0 ? edge - n * run : up === 1 ? edge + n * run : up === 2 ? edge - n * run : edge + n * run;
    if (up < 2) k.stairs(start, fixed, up, n, width, color, rise, run, baseY, 'concrete'); else k.stairs(fixed, start, up, n, width, color, rise, run, baseY, 'concrete');
    // stone cheek walls + torches along the stair
    const len = n * run;
    for (const sd of [-1, 1]) {
      const off = sd * (width / 2 + 0.25);
      if (up < 2) k.dbox((start + edge) / 2, (baseY + topY) / 2 + 0.6, fixed + off, len, topY - baseY + 1.2, 0.5, STONE_D, { mat: 'concrete' });
      else k.dbox(fixed + off, (baseY + topY) / 2 + 0.6, (start + edge) / 2, 0.5, topY - baseY + 1.2, len, STONE_D, { mat: 'concrete' });
    }
  }

  function column(x: number, y: number, z: number, h: number, broken = false) {
    k.box(x, y + h / 2, z, 1.05, h, 1.05, STONE, { tag: 'wall', mat: 'concrete' });
    k.dbox(x, y + 0.2, z, 1.4, 0.4, 1.4, STONE_D, { mat: 'concrete' });
    if (!broken) { k.dbox(x, y + h - 0.2, z, 1.45, 0.4, 1.45, STONE_D, { mat: 'concrete' }); k.dbox(x, y + h + 0.1, z, 1.2, 0.2, 1.2, STONE, { mat: 'concrete' }); }
    else { for (let i = 0; i < 4; i++) k.d('box', x + rr(-1.6, 1.6), y + 0.25, z + rr(-1.6, 1.6), rr(0.4, 0.9), rr(0.3, 0.6), rr(0.4, 0.9), STONE_D, { mat: 'concrete', yaw: R() * 3 }); k.d('box', x, y + h + 0.1, z, 0.9, 0.35, 0.8, STONE, { mat: 'concrete', yaw: 0.5, roll: 0.3 }); }
    for (let i = 1; i < 4; i++) k.dbox(x, y + (h * i) / 4, z, 1.12, 0.08, 1.12, STONE_D, { mat: 'concrete' });
  }

  function crystal(x: number, y: number, z: number, h: number, color: number, tilt = 0) {
    k.d('cone', x, y + h / 2, z, h * 0.28, h, h * 0.28, color, { emissive: color, mat: 'neon', roll: tilt, yaw: R() * 6 });
    k.d('cone', x + 0.25, y + h * 0.3, z + 0.1, h * 0.16, h * 0.6, h * 0.16, color, { emissive: color, mat: 'neon', roll: -tilt * 1.5 });
  }

  /** flat glowing rune circle on the ground */
  function rune(x: number, y: number, z: number, d: number, color: number) {
    k.d('cyl', x, y + 0.04, z, d, 0.04, d, color, { emissive: color, mat: 'neon' });
    k.d('cyl', x, y + 0.06, z, d * 0.82, 0.04, d * 0.82, 0x24303a, { mat: 'concrete' });
    k.d('cyl', x, y + 0.08, z, d * 0.5, 0.04, d * 0.5, color, { emissive: color, mat: 'neon' });
    k.d('cyl', x, y + 0.1, z, d * 0.4, 0.04, d * 0.4, 0x24303a, { mat: 'concrete' });
  }

  function banner(x: number, y: number, z: number, h: number, color: number, yaw = 0) {
    k.cyl(x, y + h / 2, z, 0.12, h, 0x5a4026, { mat: 'wood' });
    k.dbox(x, y + h * 0.8, z, 0.06, h * 0.45, 0.9, color, { mat: 'rubber', yaw });
    k.d('sphere', x, y + h + 0.05, z, 0.22, 0.22, 0.22, 0xe8c25a, { mat: 'metal' });
  }

  function waterfall(x: number, z: number, topY: number, w: number, yaw: number, mistY = SEA) {
    const drop = topY - mistY;
    k.dbox(x, topY - drop / 2, z, w, drop, 0.28, 0xbfe6ff, { mat: 'glass', yaw });
    k.dbox(x, topY - drop / 2, z, w * 0.55, drop, 0.34, 0xffffff, { mat: 'neon', yaw });
    for (let i = 0; i < 9; i++) k.d('sphere', x + rr(-w, w) * 0.6, mistY + rr(0.2, 1.6), z + rr(-w, w) * 0.4, rr(1.6, 3.2), rr(1, 2), rr(1.6, 3.2), 0xf6fbff, { mat: 'neon' });
  }

  // ================================================================ ISLANDS
  // --- S1: runner start (y 0)
  island([[-45, 40, -24, 56], [-48, 44, -45, 52], [-34, 36, -26, 40]], 0, { depth: 6 });
  // --- R: rest islet (y 2)
  island([[-6, 43, 2, 53]], 2, { depth: 8 });
  // --- S2: windmill, runner start (y 4)
  island([[20, 38, 40, 57], [40, 44, 43, 52]], 4);
  // --- W: wall-run canyon (y 4)
  island([[-52, 10, -36, 26], [-36, 18, -33, 24]], 4);
  // --- P: prison arena (y 9)
  island([[-46, -42, -19, -8], [-58.4, -14, -46, -8], [-26, -45, -18, -42]], 9);
  // --- C: temple island (y 10)
  island([[-15, -15, 15, 15]], 10);
  // --- NN: pavilion annex (y 10)
  island([[-10, -46, 10, -34]], 10);
  // --- N: tagger cliff fort (y 14)
  island([[24, -48, 44, -28], [44, -44, 47, -36]], 14);
  // --- E: waterfall island (y 8)
  island([[37, -6, 55, 14], [55, 8, 58.6, 14]], 8);
  // --- U: sky shrine (y 26)
  island([[-10, -6, 2, 6]], 26, { depth: 8 });
  // --- jump stones C -> S2 (single gaps of ~3.5 m, drops of ~0.8 m each)
  island([[1.5, 18.5, 6.5, 23.5]], 9.2, { depth: 6 });
  island([[5, 27, 10, 32]], 8.4, { depth: 6 });
  island([[11.5, 35.5, 16.5, 40.5]], 7.6, { depth: 6 });
  // --- extra stepping stones with big hops (optional shortcuts) between NN and P's north side, and N to the east rim
  island([[-34, -52, -28, -47]], 9.6, { depth: 6 });
  island([[48, -34, 54, -28]], 13.4, { depth: 6 });

  // ================================================================ BRIDGES (all walkable)
  bridge('x', -24, -6, 48, 0, 2);        // S1 -> R
  bridge('x', 2, 20, 48, 2, 4);          // R -> S2
  bridge('z', 40, 26, -40, 0, 4);        // S1 -> W (north)  (x=-40: S1 north edge z=40, W south edge z=26)
  bridge('z', 10, -8, -40, 4, 9);        // W -> P
  bridge('x', -36, -15, 12.5, 4, 10);    // W -> C
  bridge('x', 15, 37, 4, 10, 8);         // C -> E
  bridge('z', -15, -34, 0, 10, 10);      // C -> NN
  bridge('x', -19, -10, -38, 9, 10);     // P -> NN
  bridge('x', 10, 24, -40, 10, 14);      // NN -> N
  bridge('z', -28, -6, 40.5, 14, 8);     // N -> E
  bridge('z', 14, 38, 38.5, 8, 4);       // E -> S2

  // ================================================================ LAGOON STAIRS
  climb(-24, 52, 1, 0, SEA, 3.2);        // ST1: S1 east edge, foot at x~-9
  climb(20, 55, 0, 4, SEA, 3.2);         // ST2: S2 west edge, foot at x~-2
  climb(-8, -56, 3, 9, SEA, 3.2);        // ST3: far west up to P's SW landing, foot at z~+23
  climb(14, 56.8, 3, 8, SEA, 3.2);       // ST4: far east up to E's SE landing, foot at z~+44
  // piers at the stair feet
  for (const [x, z] of [[-9, 52], [-2, 55], [-56, 23.5], [56.8, 44]] as const) { k.dbox(x, SEA + 0.12, z, 5, 0.25, 5, STONE_D, { mat: 'concrete' }); keep.push([x, z, 4]); }

  // ================================================================ S1  (spawn island)
  keep.push([-38, 47, 3.5], [-30, 50, 3.5], [-24, 48, 3], [-33, 41, 3]);
  rune(-38, 0, 47, 3.6, 0x4cf2ff); rune(-30, 0, 50, 3.6, 0x4cf2ff);
  // shrine gate (grapple/wall-run friendly)
  for (const x of [-33, -27]) { k.box(x, 2.6, 43.5, 0.9, 5.2, 0.9, 0xc84b3a, { tag: 'wall', mat: 'wood' }); k.dbox(x, 0.2, 43.5, 1.3, 0.4, 1.3, STONE_D, { mat: 'concrete' }); }
  k.box(-30, 5.5, 43.5, 8.6, 0.5, 0.9, 0xc84b3a, { tag: 'platform', mat: 'wood' }); k.dbox(-30, 6.1, 43.5, 9.6, 0.25, 1.3, 0x2c2c34, { mat: 'wood' }); k.dbox(-30, 4.6, 43.5, 7.2, 0.28, 0.5, 0xc84b3a, { mat: 'wood' });
  // block steps up to a 3 m lookout
  k.box(-42.5, 0.5, 42.5, 3, 1, 3, STONE, { mat: 'concrete' }); k.box(-44, 1, 42.5, 3, 2, 3, STONE, { mat: 'concrete' }); k.box(-45.5, 1.5, 42.5, 3, 3, 3, STONE, { mat: 'concrete' });
  k.dbox(-42.5, 1.02, 42.5, 3.1, 0.06, 3.1, STONE_D, { mat: 'tile' });
  // ancient tree with solid trunk
  tree(-26.5, 0, 53.5, 2.2, 0x5fb046, true); tree(-43, 0, 54.5, 1.5, 0xf48fb8, false); tree(-46.5, 0, 48, 1.3, 0xf6a6c8, false);
  k.d('cyl', -40, 0.04, 41.6, 6, 0.06, 6, 0x57c0e8, { mat: 'glass' }); k.d('cyl', -40, 0.02, 41.6, 6.6, 0.05, 6.6, 0x8d8a7e, { mat: 'rock' });
  scatter([-45, 40, -24, 56], 0, { trees: 3, bushes: 10, flowers: 50, tufts: 90, rocks: 8 });
  banner(-36, 0, 44.2, 4.2, 0x2fb7d8); banner(-24.9, 0, 46, 4.2, 0xf2b84a, 1.5);

  // ================================================================ R (rest islet)
  keep.push([-2, 48, 4]);
  k.dbox(-2, 2.04, 48, 7, 0.06, 7, STONE, { mat: 'tile' }); k.cyl(-2, 2.9, 51.6, 0.5, 1.8, STONE, { mat: 'concrete' });
  tree(-4.5, 2, 44.5, 1.1, 0xf6a6c8, false); scatter([-6, 43, 2, 53], 2, { trees: 0, bushes: 3, flowers: 20, tufts: 25, rocks: 2 });
  k.lamp(-2, 4.2, 51.6, 0xffe6a0, 0.6);

  // ================================================================ S2 (spawn island, windmill)
  keep.push([27, 46, 3.5], [35, 45, 3.5], [38.5, 40, 3], [20, 48, 3]);
  rune(27, 4, 46, 3.6, 0xff9a4c); rune(35, 4, 45, 3.6, 0xff9a4c);
  // windmill (solid tower, decorative blades)
  k.box(31, 8.5, 53, 3.4, 9, 3.4, 0xece3cf, { tag: 'wall', mat: 'concrete' });
  k.d('cyl', 31, 8.5, 53, 4.4, 9, 4.4, 0xece3cf, { mat: 'concrete' }); k.d('cone', 31, 14.4, 53, 5.6, 2.8, 5.6, 0xc4503a, { mat: 'wood' });
  k.d('cyl', 28.2, 12, 53, 0.9, 1.4, 0.9, 0x4a3a2a, { mat: 'metal', roll: Math.PI / 2 });
  for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2 + 0.4; k.dbox(28.7, 12 + Math.cos(a) * 4.2, 53 + Math.sin(a) * 4.2, 0.12, Math.abs(Math.cos(a)) > 0.7 ? 8 : 1.3, Math.abs(Math.cos(a)) > 0.7 ? 1.3 : 8, 0xf4efe2, { mat: 'wood' }); }
  k.d('box', 31, 4.2, 51.2, 1.4, 2.2, 0.1, 0x6b4a2b, { mat: 'wood' });
  // hay and crates
  for (const [x, z] of [[24, 52], [25.4, 53.6], [24.6, 54.8]] as const) k.d('cyl', x, 4.6, z, 1.5, 1.2, 1.5, 0xe0c060, { mat: 'sand', roll: Math.PI / 2 });
  k.crate(24, 4, 41, 1.2, 0xa8793f); k.crate(25.3, 4, 41.4, 1.0, 0xb08446); k.crate(24.5, 5.2, 41.2, 0.9, 0x9b6e3a, false, 0.4);
  k.box(36, 4.5, 54, 2, 1, 2, STONE, { mat: 'concrete' }); k.box(38, 5, 54, 2, 2, 2, STONE, { mat: 'concrete' });
  tree(22.6, 4, 38.8, 1.0, 0x5fb046, false); tree(39, 4, 55, 1.3, 0xd8a03a, false);
  scatter([20, 38, 40, 57], 4, { trees: 3, bushes: 8, flowers: 40, tufts: 90, rocks: 6 });
  banner(33.5, 4, 41, 4, 0xe8553f); banner(21.5, 4, 49.5, 4, 0xe8553f, 1.6);

  // ================================================================ W (wall-run canyon)
  keep.push([-40, 12, 3], [-36, 12.5, 4], [-40, 25, 3]);
  // two tall ruin walls form a corridor to wall-run (and a crest you can grapple/hop onto)
  k.box(-50.4, 9.5, 20, 1.2, 11, 11, STONE, { tag: 'wall', mat: 'brick' }); k.box(-42.4, 9.5, 20, 1.2, 11, 11, STONE, { tag: 'wall', mat: 'brick' });
  for (const x of [-50.4, -42.4]) for (let i = 0; i < 6; i++) k.dbox(x + (x < -46 ? 0.65 : -0.65), 4.5 + i * 1.9, 20 + rr(-4, 4), 0.1, 0.9, 1.6, STONE_D, { mat: 'brick' });
  for (let i = 0; i < 6; i++) k.d('box', -46.4 + rr(-2, 2), 4.3, 14.5 + i * 2, rr(0.6, 1.4), rr(0.3, 0.8), rr(0.6, 1.2), STONE_D, { mat: 'brick', yaw: R() * 3 });
  for (const z of [16.5, 20, 23.5]) { k.dbox(-46.4, 14.8, z, 8.4, 0.5, 0.7, STONE_D, { mat: 'concrete' }); }
  k.box(-46.4, 6, 12.5, 2, 4, 2, STONE, { mat: 'concrete' });           // hop-up block at the canyon mouth
  tree(-35.2, 4, 21, 1.1, 0x5fb046, false); tree(-50, 4, 12, 1.4, 0xd8a03a, false); tree(-38.5, 4, 14, 0.9, 0xf6a6c8, false);
  scatter([-52, 10, -36, 26], 4, { trees: 0, bushes: 6, flowers: 30, tufts: 60, rocks: 6 });
  k.d('cyl', -40, 4.04, 20, 4, 0.06, 4, 0x57c0e8, { mat: 'glass' });
  banner(-37.2, 4, 24.5, 3.8, 0x8a5be0);

  // ================================================================ P (prison arena, ruin ring)
  const PX = -32, PZ = -18;
  const prison = k.prison(PX, PZ, 9);
  keep.push([PX, PZ, 8], [PX, PZ - 10, 6], [-40, -8, 3], [-19, -11, 3], [-19, -38, 3]);
  // paved arena + rune ring
  k.dbox(PX, 9.04, PZ - 6, 22, 0.08, 26, 0xd8d0bc, { mat: 'tile' });
  rune(PX, 9, PZ + 0, 9.6, 0xff3355); rune(PX, 9, PZ - 10.5, 4.2, 0x2affc4);
  // ring of columns around (PX, -24); openings toward the bridges and the jump
  const RX = PX, RZ = -24, RR = 12;
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2, x = RX + Math.cos(a) * RR, z = RZ + Math.sin(a) * RR;
    const southOpen = z > -13 && Math.abs(x - -40) < 4.5;          // bridge to W
    const eastOpen = x > RX + 9 && z > -17;                        // gap jump to C
    const neOpen = x > RX + 9 && z < -33 && z > -40;               // bridge to NN
    if (southOpen || eastOpen || neOpen || x < -44.5 || x > -19.6) continue;
    const broken = i % 3 === 1;
    column(x, 9, z, broken ? 3.2 + rr(0, 2) : 7, broken);
    if (!broken && i % 2 === 0) { const a2 = ((i + 1) / 16) * Math.PI * 2, x2 = RX + Math.cos(a2) * RR, z2 = RZ + Math.sin(a2) * RR; if (!(x2 < -44.5 || x2 > -19.6)) k.pipe(x, 16.1, z, x2, 16.1, z2, 0.0001, STONE, {}), k.dbox((x + x2) / 2, 16.4, (z + z2) / 2, Math.hypot(x2 - x, z2 - z), 0.6, 1.0, STONE_D, { mat: 'concrete', yaw: Math.atan2(x2 - x, z2 - z) - Math.PI / 2 }); }
  }
  // tall lookout pillar for grapple access to the prison's roof
  k.box(-44, 15, -39.5, 2, 12, 2, STONE, { tag: 'wall', mat: 'concrete' }); k.dbox(-44, 21.3, -39.5, 2.8, 0.6, 2.8, STONE_D, { mat: 'concrete' });
  crystal(-21.5, 9, -36, 3, 0xff3d9a, 0.2); crystal(-22.4, 9, -35.2, 2, 0xff3d9a, -0.3);
  banner(-43.4, 9, -10.6, 4, 0xe03a58); banner(-20.4, 9, -9.5, 4, 0xe03a58, 1.2);
  tree(-45, 9, -30, 1.3, 0x4f9d3f, false); tree(-21, 9, -25, 1.2, 0xd8a03a, false);
  scatter([-46, -42, -19, -8], 9, { trees: 1, bushes: 8, flowers: 30, tufts: 70, rocks: 8 });
  waterfall(-25, -45.3, 9, 3.2, 0);
  // outlying stone: northern stepping stone and small ruin
  k.dbox(-31, 9.64, -49.5, 5.2, 0.06, 4.8, STONE, { mat: 'tile' }); k.dbox(-31, 10.3, -51.5, 1.2, 1.3, 0.5, STONE, { mat: 'concrete' });

  // ================================================================ C (central temple)
  keep.push([0, 0, 15], [0, -15, 3.5], [-15, 12.5, 3.5], [15, 4, 3.5], [-15, -11, 3.5]);
  k.dbox(0, 10.04, 0, 26, 0.08, 26, 0xd8d0bc, { mat: 'tile' });
  for (let i = 0; i < 16; i++) k.d('box', rr(-12, 12), 10.1, rr(-12, 12), rr(0.7, 2.2), 0.08, rr(0.7, 2.2), pick(LEAF), { mat: 'grass', yaw: R() * 3 });
  k.slab(-9, 10, -9, 9, 11.2, 9, STONE, { mat: 'concrete' });
  k.slab(-5.5, 11.2, -5.5, 5.5, 12.7, 5.5, 0xd8cdb0, { mat: 'concrete' });
  k.slab(-2.4, 12.7, -2.4, 2.4, 14.0, 2.4, 0xe2d8bf, { mat: 'concrete' });
  const st = (dir: 0 | 1 | 2 | 3, start: number, steps: number, w: number, base: number, rise: number) => {
    if (dir < 2) { k.stairs(start, 0, dir, steps, w, STONE, rise, 0.55, base, 'concrete'); } else { k.stairs(0, start, dir, steps, w, STONE, rise, 0.55, base, 'concrete'); }
  };
  st(1, 9 + 4 * 0.55, 4, 6, 10, 0.3); st(0, -9 - 4 * 0.55, 4, 6, 10, 0.3); st(3, 9 + 4 * 0.55, 4, 6, 10, 0.3); st(2, -9 - 4 * 0.55, 4, 6, 10, 0.3);
  st(1, 5.5 + 5 * 0.55, 5, 4.4, 11.2, 0.3); st(0, -5.5 - 5 * 0.55, 5, 4.4, 11.2, 0.3); st(3, 5.5 + 5 * 0.55, 5, 4.4, 11.2, 0.3); st(2, -5.5 - 5 * 0.55, 5, 4.4, 11.2, 0.3);
  st(1, 2.4 + 4 * 0.55, 4, 3, 12.7, 0.325); st(0, -2.4 - 4 * 0.55, 4, 3, 12.7, 0.325); st(3, 2.4 + 4 * 0.55, 4, 3, 12.7, 0.325); st(2, -2.4 - 4 * 0.55, 4, 3, 12.7, 0.325);
  // sanctuary: altar, floating crystal, braziers
  k.box(0, 14.55, 0, 1.4, 1.1, 1.4, 0xb9ad90, { mat: 'concrete' });
  k.d('cone', 0, 16.6, 0, 0.9, 1.5, 0.9, 0x4cf2ff, { emissive: 0x4cf2ff, mat: 'neon' }); k.d('cone', 0, 15.2, 0, 0.9, 1.3, 0.9, 0x4cf2ff, { emissive: 0x4cf2ff, mat: 'neon', pitch: Math.PI });
  k.light(0, 16.5, 0, 0x4cf2ff, 40, 26);
  rune(0, 14, 0, 3.2, 0x4cf2ff);
  for (const [x, z] of [[-1.9, -1.9], [1.9, -1.9], [-1.9, 1.9], [1.9, 1.9]] as const) { k.d('cyl', x, 14.5, z, 0.4, 1, 0.4, 0x3a3a40, { mat: 'metal' }); k.d('cone', x, 15.3, z, 0.4, 0.6, 0.4, 0xffa040, { emissive: 0xffa040, mat: 'neon' }); }
  // outer column ring (corner positions leave the four stairways free)
  for (let i = 0; i < 8; i++) {
    const a = (22.5 + i * 45) * Math.PI / 180, x = Math.cos(a) * 11.5, z = Math.sin(a) * 11.5;
    const broken = i % 2 === 1;
    column(x, 10, z, broken ? 3.4 + rr(0, 2.4) : 7.2, broken);
  }
  // ruined tall walls: wall-run + grapple
  k.box(-13.2, 14.5, 9, 1.2, 9, 10, STONE, { tag: 'wall', mat: 'brick' }); k.box(13.2, 14.5, -9, 1.2, 9, 10, STONE, { tag: 'wall', mat: 'brick' });
  for (const [x, z] of [[-13.2, 9], [13.2, -9]] as const) { const o = x < 0 ? 0.65 : -0.65; for (let i = 0; i < 6; i++) k.dbox(x + o, 11 + i * 1.4, z + rr(-4, 4), 0.1, 0.8, 1.7, STONE_D, { mat: 'brick' }); }
  // tall crystal spire -> sky shrine U
  const spire = [[-12.5, 10, -1, 2.4, 7], [-12.5, 17, -1, 1.9, 7], [-12.5, 24, -1, 1.4, 1.5]] as const;
  for (const [x, y0, z, w, h] of spire) k.box(x, y0 + h / 2, z, w, h, w, 0x9b93ad, { tag: 'wall', mat: 'rock' });
  crystal(-12.5, 25.5, -1, 3.2, 0xb08cff, 0); k.light(-12.5, 27, -1, 0xb08cff, 25, 20);
  // sky shrine on U
  k.dbox(-4, 26.04, 0, 11, 0.08, 11, 0xd8d0bc, { mat: 'tile' }); rune(-4, 26, 0, 6, 0xb08cff);
  for (const [x, z] of [[-8.5, -4.5], [0.5, -4.5], [-8.5, 4.5], [0.5, 4.5]] as const) column(x, 26, z, 4.6, (x + z) % 2 === 0);
  tree(-4, 26, 0.5, 1.2, 0xf6a6c8, false);
  banner(-9, 26, 0, 3.6, 0xb08cff);
  scatter([-15, -15, 15, 15], 10, { trees: 3, bushes: 14, flowers: 40, tufts: 120, rocks: 10, cherry: 3 });
  waterfall(-8, 15.3, 10, 3.6, 0); waterfall(15.3, -8, 10, 3, Math.PI / 2);

  // ================================================================ NN (pavilion)
  keep.push([0, -34, 3.5], [10, -40, 3.5], [-10, -38, 3.5]);
  for (const [x, z] of [[-4.5, -44.4], [4.5, -44.4], [-4.5, -35.6], [4.5, -35.6]] as const) column(x, 10, z, 6);
  k.box(0, 16.3, -40, 11.4, 0.6, 10.4, STONE, { tag: 'platform', mat: 'concrete' }); k.dbox(0, 16.8, -40, 12.2, 0.4, 11.2, 0xc4503a, { mat: 'wood' });
  k.d('cone', 0, 18.4, -40, 11.6, 2.8, 10.4, 0xc4503a, { mat: 'wood', yaw: Math.PI / 4 });
  k.lamp(0, 15.4, -40, 0xffe0a0, 0.7);
  k.dbox(0, 10.04, -40, 16, 0.08, 10, 0xd8d0bc, { mat: 'tile' });
  scatter([-10, -46, 10, -34], 10, { trees: 2, bushes: 6, flowers: 30, tufts: 70, rocks: 4, cherry: 2 });

  // ================================================================ N (tagger fort)
  keep.push([34, -38, 4], [24, -40, 3.5], [40.5, -28, 3.5]);
  k.box(31, 15.2, -46.6, 12, 2.4, 1.2, STONE, { tag: 'wall', mat: 'brick' }); k.box(26.2, 15.0, -43, 1.2, 2, 6, STONE, { tag: 'wall', mat: 'brick' });
  k.box(41.8, 15.5, -46, 1.2, 3, 3.2, STONE, { tag: 'wall', mat: 'brick' }); k.box(33, 14.9, -30.6, 8, 1.8, 1.2, STONE, { tag: 'wall', mat: 'brick' });
  for (let i = 0; i < 5; i++) k.dbox(27 + i * 2.7, 16.6, -46.6, 1.3, 0.6, 1.3, STONE, { mat: 'brick' });
  k.box(40, 22, -44.5, 2.4, 16, 2.4, 0x8a7fa0, { tag: 'wall', mat: 'rock' }); k.box(40, 31, -44.5, 1.7, 2, 1.7, 0x8a7fa0, { tag: 'wall', mat: 'rock' });
  for (const [x, z, h, c] of [[44.5, -41, 3.4, 0xff3d9a], [45.4, -39.6, 2.2, 0xff3d9a], [37.2, -46.6, 2.6, 0x4cf2ff], [27.6, -33, 2.0, 0x4cf2ff]] as const) crystal(x, 14, z, h, c, 0.15);
  k.light(44.5, 16, -40.5, 0xff3d9a, 28, 22);
  rune(34, 14, -38, 4, 0xff3d9a);
  banner(25.4, 14, -30, 4, 0x8a5be0); banner(42.8, 14, -30, 4, 0x8a5be0, 1.4);
  tree(28, 14, -45, 1.2, 0xd8a03a, false); tree(43, 14, -31, 1.0, 0x4f9d3f, false);
  scatter([24, -48, 44, -28], 14, { trees: 1, bushes: 8, flowers: 25, tufts: 70, rocks: 8 });
  k.dbox(50.5, 13.4 + 0.04, -31, 5.2, 0.06, 5.2, STONE, { mat: 'tile' });

  // ================================================================ E (waterfall island)
  keep.push([40.5, -6, 3.5], [38.5, 14, 3.5], [56.8, 14, 3.5]);
  waterfall(55.4, 2, 8, 3.8, Math.PI / 2);
  k.d('cyl', 52, 8.03, 2, 7, 0.08, 7, 0x57c0e8, { mat: 'glass' }); k.d('cyl', 52, 8.0, 2, 8, 0.06, 8, 0x8d8a7e, { mat: 'rock' });
  for (const [x, z, h, w] of [[45.5, 7.5, 9, 3], [50.5, -2.5, 14, 2.8], [41.5, 9, 6, 2.6]] as const) {
    k.box(x, 8 + h / 2, z, w, h, w, 0x9a8d78, { tag: 'wall', mat: 'rock' }); k.dbox(x, 8 + h + 0.15, z, w + 0.2, 0.3, w + 0.2, GRASS, { mat: 'grass' });
    k.d('sphere', x + w * 0.6, 8.3, z, 1.4, 0.8, 1.4, pick(ROCKS), { mat: 'rock' });
  }
  k.box(47, 8.6, -3.4, 2.4, 1.2, 2.4, STONE, { mat: 'concrete' });
  tree(52.5, 8, 10, 1.3, 0xf6a6c8, false); tree(38.7, 8, -2.5, 1.0, 0x5fb046, false); tree(54, 8, -3.8, 1.2, 0x4f9d3f, false);
  scatter([37, -6, 55, 14], 8, { trees: 0, bushes: 8, flowers: 40, tufts: 80, rocks: 6 });
  banner(44, 8, -4.8, 3.8, 0x2fb7d8);

  // ---- jump stones: small decoration
  for (const [x, y, z] of [[4, 9.2, 21], [7.5, 8.4, 29.5], [14, 7.6, 38]] as const) { tree(x + 1.2, y, z, 0.7, pick([0xf6a6c8, 0x5fb046]), false); k.d('sphere', x - 1.2, y + 0.2, z - 1, 1.2, 0.6, 1, pick(ROCKS), { mat: 'rock' }); }
  crystal(-31, 9.6, -50, 2.2, 0x4cf2ff, 0.1); crystal(51, 13.4, -31, 2.4, 0xffd166, -0.15);

  // ================================================================ BACKGROUND: distant islands, wind turbines, clouds (visual only)
  const far: [number, number, number, number, number][] = [
    [-170, 6, -90, 34, 12], [-140, 24, 70, 26, 9], [-190, -2, 20, 40, 14], [150, 18, -110, 30, 10], [180, 4, 30, 44, 16],
    [130, 30, 120, 28, 9], [-60, 12, -190, 36, 12], [40, 22, -210, 42, 15], [20, 0, 200, 40, 14], [-120, 16, 150, 30, 10], [210, 40, -40, 24, 8], [-215, 36, -60, 26, 9],
  ];
  for (const [x, y, z, s, h] of far) {
    k.d('cone', x, y - h * 0.45, z, s, h, s * 0.9, 0xb4b8cc, { mat: 'rock', pitch: Math.PI });
    k.d('cyl', x, y + 0.5, z, s, 2.2, s * 0.9, 0xa9d68a, { mat: 'grass' });
    for (let i = 0; i < 5; i++) { const tx = x + rr(-0.4, 0.4) * s, tz = z + rr(-0.4, 0.4) * s; k.d('cone', tx, y + 4.6, tz, 4.5, 7, 4.5, 0x5a9a58, { mat: 'grass' }); }
    k.d('cone', x - 0.2 * s, y - h * 0.25, z + 0.1 * s, s * 0.2, h * 0.5, s * 0.2, 0xa4a8bc, { mat: 'rock', pitch: Math.PI });
  }
  for (let i = 0; i < 46; i++) {
    const ang = R() * 6.283, d = rr(110, 300), x = Math.cos(ang) * d, z = Math.sin(ang) * d, y = rr(-25, 55), s = rr(18, 46);
    for (let j = 0; j < 5; j++) k.d('sphere', x + rr(-0.8, 0.8) * s, y + rr(-0.15, 0.2) * s, z + rr(-0.8, 0.8) * s, s * rr(0.6, 1), s * rr(0.3, 0.5), s * rr(0.6, 1), 0xfdfeff, { mat: 'neon' });
  }
  // a few low clouds just below the playable islands for depth
  for (let i = 0; i < 16; i++) { const x = rr(-110, 110), z = rr(-110, 110); if (Math.abs(x) < 62 && Math.abs(z) < 62) continue; k.d('sphere', x, rr(-14, -2), z, rr(14, 30), rr(4, 8), rr(14, 30), 0xffffff, { mat: 'neon' }); }

  return k.finish({
    id: 'skyislands', name: 'Sky Islands', skyTop: 0x2a6fd6, skyBottom: 0xcfe8ff, fog: 0xbfd9f5,
    spawns: [v3(-38, 0.1, 47), v3(-30, 0.1, 50), v3(27, 4.1, 46), v3(35, 4.1, 45)],
    taggerSpawn: v3(34, 14.1, -38),
    prison,
    bounds: { min: v3(-59.1, -30, -59.1), max: v3(59.1, 40, 59.1) },
    env: { sunDir: [60, 80, 30], sunColor: 0xfff0d0, sunIntensity: 3.2, hemiIntensity: 1.2, fogNear: 70, fogFar: 320, exposure: 1.0, sunDisc: true },
  });
}
export const SKYISLANDS_MAP: MapDef = build();
