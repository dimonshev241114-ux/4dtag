import type { BoxDef, MapDef } from './types';
import { v3 } from '../vec';

/** Phase-1 test arena: flat floor, stairs, pillars, platforms and walls to exercise collision. */
function build(): MapDef {
  const boxes: BoxDef[] = [];
  const add = (x: number, y: number, z: number, w: number, h: number, d: number, color: number, tag: BoxDef['tag'] = 'platform', yaw = 0, emissive?: number, extra: Partial<BoxDef> = {}) =>
    boxes.push({ pos: v3(x, y, z), size: v3(w, h, d), color, tag, yaw, emissive, ...extra });

  add(0, -0.5, 0, 120, 1, 120, 0x2b3a67, 'floor');
  add(0, 6, -60, 120, 12, 1, 0x3d5a80, 'wall');
  add(0, 6, 60, 120, 12, 1, 0x3d5a80, 'wall');
  add(-60, 6, 0, 1, 12, 120, 0x3d5a80, 'wall');
  add(60, 6, 0, 1, 12, 120, 0x3d5a80, 'wall');
  // staircase (0.3 m steps — tests autostep)
  for (let i = 0; i < 10; i++) add(-10, (0.3 + i * 0.3) / 2, -10 - i * 0.8, 6, 0.3 + i * 0.3, 0.8, 0xee6c4d);
  // jump platforms of rising height (top surfaces at 1.2, 2.4, ...)
  const cols = [0xf4a261, 0xe9c46a, 0x2a9d8f, 0x4cc9f0, 0xb5179e, 0xff006e];
  for (let i = 0; i < 6; i++) { const h = 1.2 + i * 1.2; add(8 + i * 5, h / 2, 12, 4, h, 4, cols[i]!); }
  // pillars
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    add(Math.cos(a) * 22, 4, Math.sin(a) * 22, 2.5, 8, 2.5, 0x7209b7, 'wall', 0, undefined, { wallRun: false }); // grapple-only pillars
  }
  // tall parallel walls (wall-run testing in Phase 2)
  add(30, 5, -20, 1, 10, 30, 0x00b4d8, 'wall', 0, 0x003344);
  add(36, 5, -20, 1, 10, 30, 0xff9f1c, 'wall', 0, 0x331f00);
  // crates
  add(-25, 0.75, 15, 3, 1.5, 3, 0xe63946);
  add(-21, 0.5, 18, 2, 1, 2, 0x06d6a0);
  add(-28, 1.25, 20, 2, 2.5, 6, 0xffd166);
  // low tunnel (1.4 m clearance): tests crouch + headroom
  add(-40, 0.7, 26.5, 8, 1.4, 0.5, 0x555577); add(-40, 0.7, 33.5, 8, 1.4, 0.5, 0x555577);
  add(-40, 1.65, 30, 8, 0.5, 7.5, 0x8888aa);
  // angled wall
  add(0, 2, 30, 14, 4, 1, 0xef476f, 'wall', 0.5);

  // ---- prison: barred 6x6 cage with a roof at the south-east, release switch in front of it ----
  const PX = 40, PZ = 40, W = 6, H = 4;
  const bar = (x: number, z: number, w: number, d: number) =>
    add(x, H / 2, z, w, H, d, 0xff3355, 'wall', 0, 0x550011, { wallRun: false, grapple: false });
  for (let i = 0; i <= 8; i++) {          // bars every 0.75 m (0.55 m gap: a 0.7 m wide player cannot squeeze out)
    const o = -W / 2 + (i * W) / 8;
    bar(PX + o, PZ - W / 2, 0.2, 0.2); bar(PX + o, PZ + W / 2, 0.2, 0.2);
    if (i > 0 && i < 8) { bar(PX - W / 2, PZ + o, 0.2, 0.2); bar(PX + W / 2, PZ + o, 0.2, 0.2); }
  }
  add(PX, H + 0.25, PZ, W + 0.6, 0.5, W + 0.6, 0x33111a, 'wall', 0, 0x220008, { wallRun: false, grapple: false }); // roof
  add(PX, 0.03, PZ - W / 2 - 4, 3.2, 0.06, 3.2, 0x2affc4, 'decor', 0, 0x0aa88a);                                // release switch pad
  add(PX, 2.5, PZ - W / 2 - 6.2, 0.4, 5, 0.4, 0x2affc4, 'decor', 0, 0x19d6a8, { grapple: false, wallRun: false });  // beacon pillar

  return {
    id: 'training', name: 'Training Grounds', skyTop: 0x1b0f4a, skyBottom: 0xff7ab6, fog: 0x7a4ea8,
    spawns: [v3(0, 0.1, 0), v3(4, 0.1, 4), v3(-4, 0.1, 4), v3(4, 0.1, -4)],
    taggerSpawn: v3(0, 0.1, -30),
    prison: {
      cells: [v3(PX - 1.6, 0.1, PZ - 1.6), v3(PX + 1.6, 0.1, PZ - 1.6), v3(PX - 1.6, 0.1, PZ + 1.6), v3(PX + 1.6, 0.1, PZ + 1.6)],
      switchPos: v3(PX, 0, PZ - W / 2 - 4),
      releasePos: v3(PX, 0.1, PZ - W / 2 - 7.5),
    },
    bounds: { min: v3(-59.1, -30, -59.1), max: v3(59.1, 40, 59.1) },
    boxes,
  };
}
export const TRAINING_MAP: MapDef = build();
