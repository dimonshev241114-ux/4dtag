import type { BoxDef, GravityZone, MapDef, PortalDef } from './types';
import { v3 } from '../vec';

/**
 * Dimension Lab: the showcase for the four "4D" mechanics.
 *  - IMPOSSIBLE ROOM: a 6x6 hut at the centre. Its front door leads into a 36x36 hall that is nowhere near it; the hall's exit
 *    puts you back in the hut's tiny lobby (which also has a normal back door).
 *  - ENDLESS CORRIDOR: walk east down the corridor in the north-east and you arrive back where you started.
 *  - GRAVITY ZONES: moon (west), heavy pit (east), updraft column (south).
 *  - DIMENSION SHIFT: every 30 s the world flips; different walls exist and a rift portal pair opens in dimension 1.
 */
function build(): MapDef {
  const boxes: BoxDef[] = [];
  const portals: PortalDef[] = [];
  const zones: GravityZone[] = [];
  const add = (x: number, y: number, z: number, w: number, h: number, d: number, color: number, tag: BoxDef['tag'] = 'platform', yaw = 0, emissive?: number, extra: Partial<BoxDef> = {}) =>
    boxes.push({ pos: v3(x, y, z), size: v3(w, h, d), color, tag, yaw, emissive, ...extra });

  /** A doorway: posts + lintel (solid) around an opening that has no collider, plus the portal itself. */
  const PW = 2.4, PH = 3.2;
  const gate = (id: string, link: string, x: number, z: number, yaw: number, color: number, dim?: 0 | 1, frame = true) => {
    portals.push({ id, pos: v3(x, PH / 2, z), yaw, w: PW, h: PH, link, color, dim });
    if (!frame) return;
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);      // right vector
    const extra: Partial<BoxDef> = dim === undefined ? { grapple: false } : { grapple: false, dim };
    for (const sgn of [-1, 1]) add(x + rx * sgn * (PW / 2 + 0.25), (PH + 0.5) / 2, z + rz * sgn * (PW / 2 + 0.25), 0.5, PH + 0.5, 0.6, 0x222244, 'decor', yaw, color, extra);
    add(x, PH + 0.25, z, PW + 1.0, 0.5, 0.6, 0x222244, 'decor', yaw, color, extra);
  };

  // ---------- arena shell ----------
  add(0, -0.5, 0, 120, 1, 120, 0x1e2a4a, 'floor');
  add(0, 6, -60, 120, 12, 1, 0x34506f, 'wall');
  add(0, 6, 60, 120, 12, 1, 0x34506f, 'wall');
  add(-60, 6, 0, 1, 12, 120, 0x34506f, 'wall');
  add(60, 6, 0, 1, 12, 120, 0x34506f, 'wall');

  // ---------- the hut (6x6, walls 4 high, roofed) ----------
  const WH = 4, T = 0.4;
  const hutWall = (x: number, z: number, w: number, d: number) => add(x, WH / 2, z, w, WH, d, 0x6c7a9c, 'wall');
  // south wall (front door = portal A) and north wall (plain back door), each with a 2.4 m opening
  for (const z of [3, -3]) {
    hutWall(-2.1, z, 1.8, T); hutWall(2.1, z, 1.8, T);
    add(0, (PH + WH) / 2, z, PW, WH - PH, T, 0x6c7a9c, 'wall');
  }
  // east wall solid; west wall has an opening (portal B) onto a 2 m deep alcove
  hutWall(3, 0, T, 6.4);
  hutWall(-3, -2.1, T, 1.8); hutWall(-3, 2.1, T, 1.8);
  add(-3, (PH + WH) / 2, 0, T, WH - PH, PW, 0x6c7a9c, 'wall');
  add(-4, WH / 2, -1.4, 2, WH, T, 0x6c7a9c, 'wall'); add(-4, WH / 2, 1.4, 2, WH, T, 0x6c7a9c, 'wall'); add(-5.2, WH / 2, 0, T, WH, 3, 0x6c7a9c, 'wall');
  add(0, WH + 0.2, 0, 6.8, 0.4, 6.8, 0x4a5575, 'platform');
  gate('A', 'H1', 0, 3, Math.PI, 0x4cf2ff, undefined, false);
  gate('B', 'H2', -3, 0, -Math.PI / 2, 0xff3d9a, undefined, false);

  // ---------- the hall (36x36, sealed except by portals) ----------
  const HH = 12;
  const hall = { x0: -56, x1: -20, z0: -56, z1: -20 };
  add(hall.x1, HH / 2, (hall.z0 + hall.z1) / 2, 1, HH, 37, 0x3b2f63, 'wall', 0, undefined, { grapple: false });
  add(hall.x0, HH / 2, (hall.z0 + hall.z1) / 2, 1, HH, 37, 0x3b2f63, 'wall', 0, undefined, { grapple: false });
  add((hall.x0 + hall.x1) / 2, HH / 2, hall.z0, 37, HH, 1, 0x3b2f63, 'wall', 0, undefined, { grapple: false });
  add((hall.x0 + hall.x1) / 2, HH / 2, hall.z1, 37, HH, 1, 0x3b2f63, 'wall', 0, undefined, { grapple: false });
  gate('H1', 'A', -24, -30, Math.PI / 2, 0x4cf2ff);
  gate('H2', 'B', -38, -52, Math.PI, 0xff3d9a);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    const px = -50 + i * 11, pz = -48 + j * 11;
    if (Math.hypot(px + 24, pz + 30) < 6 || Math.hypot(px + 38, pz + 52) < 6) continue;
    add(px, 3, pz, 2.5, 6, 2.5, 0x7a5cc7, 'wall', 0, 0x1a0f40);
  }
  add(-40, 1.5, -30, 6, 3, 6, 0xe9a23b, 'platform');   // a central block to hide behind / climb

  // ---------- endless corridor (north-east) ----------
  add(30, 3, -43, 37, 6, 1, 0x2f6f6a, 'wall'); add(30, 3, -37, 37, 6, 1, 0x2f6f6a, 'wall'); add(48.75, 3, -40, 0.5, 6, 7, 0x2f6f6a, 'wall');
  gate('C1', 'C2', 44, -40, Math.PI / 2, 0xffd166);
  gate('C2', 'C1', 16, -40, -Math.PI / 2, 0xffd166);

  // ---------- gravity zones ----------
  zones.push({ min: v3(-52, 0, 4), max: v3(-32, 26, 24), scale: 0.3, color: 0x8fd3ff });     // moon
  zones.push({ min: v3(28, 0, 4), max: v3(48, 30, 24), scale: 2.2, color: 0xff7a3d });         // heavy
  zones.push({ min: v3(-3, 0, 31), max: v3(3, 19, 37), scale: -0.35, color: 0x7dffb0 });      // updraft
  for (const [x, y, z, w, d] of [[-48, 3, 8, 4, 4], [-42, 7, 14, 4, 4], [-36, 11, 9, 4, 4], [-46, 15, 19, 4, 4]] as const) add(x, y, z, w, 1, d, 0x35b9e6, 'platform');
  for (const [x, z] of [[33, 9], [40, 14], [35, 20], [44, 8]] as const) add(x, 1.5, z, 3, 3, 3, 0xd9552b, 'platform');
  add(8, 15.5, 34, 8, 1, 8, 0x2fd18a, 'platform');

  // ---------- dimension-specific geometry ----------
  add(-12, 2, 14, 14, 4, 1, 0xe63946, 'wall', 0, 0x3a0a10, { dim: 0 });
  add(13, 2, 18, 1, 4, 12, 0xe63946, 'wall', 0, 0x3a0a10, { dim: 0 });
  add(12, 2, 14, 14, 4, 1, 0x4361ee, 'wall', 0, 0x0a1040, { dim: 1 });
  add(-13, 2, 18, 1, 4, 12, 0x4361ee, 'wall', 0, 0x0a1040, { dim: 1 });
  add(0, 5, 24, 10, 0.6, 3, 0x7b6cff, 'platform', 0, 0x1b1560, { dim: 1 });
  gate('R1', 'R2', -26, 8, -Math.PI / 2, 0xb388ff, 1);
  gate('R2', 'R1', 26, 8, Math.PI / 2, 0xb388ff, 1);

  // ---------- cover ----------
  add(18, 0.75, -8, 3, 1.5, 3, 0xe63946); add(-18, 0.75, -10, 3, 1.5, 3, 0x06d6a0); add(20, 1, 30, 2, 2, 6, 0xffd166);
  for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2 + 0.3; add(Math.cos(a) * 16, 3, Math.sin(a) * 16 - 4, 2, 6, 2, 0x7209b7, 'wall', 0, undefined, { wallRun: false }); }

  // ---------- prison (6x6 bars, roof, switch pad) ----------
  const PX = 42, PZ = 46, PWID = 6, PH2 = 4;
  const bar = (x: number, z: number) => add(x, PH2 / 2, z, 0.2, PH2, 0.2, 0xff3355, 'wall', 0, 0x550011, { wallRun: false, grapple: false });
  for (let i = 0; i <= 8; i++) {
    const o = -PWID / 2 + (i * PWID) / 8;
    bar(PX + o, PZ - PWID / 2); bar(PX + o, PZ + PWID / 2);
    if (i > 0 && i < 8) { bar(PX - PWID / 2, PZ + o); bar(PX + PWID / 2, PZ + o); }
  }
  add(PX, PH2 + 0.25, PZ, PWID + 0.6, 0.5, PWID + 0.6, 0x33111a, 'wall', 0, 0x220008, { wallRun: false, grapple: false });
  add(PX, 0.03, PZ - PWID / 2 - 4, 3.2, 0.06, 3.2, 0x2affc4, 'decor', 0, 0x0aa88a);
  add(PX, 2.5, PZ - PWID / 2 - 6.2, 0.4, 5, 0.4, 0x2affc4, 'decor', 0, 0x19d6a8, { grapple: false, wallRun: false });

  return {
    id: 'dimlab',
    name: 'Dimension Lab',
    skyTop: 0x050a24, skyBottom: 0x1b5e7a, fog: 0x0b2740,
    spawns: [v3(8, 0.1, 8), v3(-8, 0.1, 8), v3(0, 0.1, -12), v3(10, 0.1, -22)],
    taggerSpawn: v3(0, 0.1, -50),
    prison: {
      cells: [v3(PX - 1.6, 0.1, PZ - 1.6), v3(PX + 1.6, 0.1, PZ - 1.6), v3(PX - 1.6, 0.1, PZ + 1.6), v3(PX + 1.6, 0.1, PZ + 1.6)],
      switchPos: v3(PX, 0, PZ - PWID / 2 - 4),
      releasePos: v3(PX, 0.1, PZ - PWID / 2 - 7.5),
    },
    bounds: { min: v3(-59.1, -30, -59.1), max: v3(59.1, 40, 59.1) },
    boxes, portals, zones,
    shift: { interval: 30, warn: 4 },
  };
}

export const DIMLAB_MAP: MapDef = build();
