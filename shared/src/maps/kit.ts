import type { BoxDef, DecoDef, GravityZone, MapDef, PointLightDef, PortalDef, PrisonDef, SurfaceKind } from './types';
import { v3 } from '../vec';

export interface BoxOpts { tag?: BoxDef['tag']; mat?: SurfaceKind; yaw?: number; emissive?: number; dim?: 0 | 1; wallRun?: boolean; grapple?: boolean }
export interface DecoOpts { mat?: SurfaceKind; emissive?: number; yaw?: number; pitch?: number; roll?: number }

/** Small builder shared by every map file: solid boxes (collide + render) and deco (render only), with helpers for common set pieces. */
export class MapKit {
  boxes: BoxDef[] = [];
  deco: DecoDef[] = [];
  lights: PointLightDef[] = [];
  portals: PortalDef[] = [];
  zones: GravityZone[] = [];

  /** solid box by centre + size */
  box(x: number, y: number, z: number, w: number, h: number, d: number, color: number, o: BoxOpts = {}) {
    const b: BoxDef = { pos: v3(x, y, z), size: v3(w, h, d), color, tag: o.tag ?? 'platform' };
    if (o.yaw) b.yaw = o.yaw; if (o.emissive) b.emissive = o.emissive; if (o.dim !== undefined) b.dim = o.dim;
    if (o.mat) b.mat = o.mat; if (o.wallRun !== undefined) b.wallRun = o.wallRun; if (o.grapple !== undefined) b.grapple = o.grapple;
    this.boxes.push(b);
    return b;
  }
  /** solid box from min corner to max corner */
  slab(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, color: number, o: BoxOpts = {}) {
    return this.box((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0), color, o);
  }
  /** ground plane whose TOP is y=0 */
  ground(w: number, d: number, color: number, mat: SurfaceKind = 'concrete', cx = 0, cz = 0) { return this.box(cx, -0.5, cz, w, 1, d, color, { tag: 'floor', mat }); }

  d(shape: DecoDef['shape'], x: number, y: number, z: number, sx: number, sy: number, sz: number, color: number, o: DecoOpts = {}) {
    const e: DecoDef = { shape, pos: v3(x, y, z), size: v3(sx, sy, sz), color };
    if (o.mat) e.mat = o.mat; if (o.emissive) e.emissive = o.emissive; if (o.yaw) e.yaw = o.yaw; if (o.pitch) e.pitch = o.pitch; if (o.roll) e.roll = o.roll;
    this.deco.push(e);
  }
  dbox(x: number, y: number, z: number, w: number, h: number, dd: number, color: number, o: DecoOpts = {}) { this.d('box', x, y, z, w, h, dd, color, o); }
  cyl(x: number, y: number, z: number, diameter: number, h: number, color: number, o: DecoOpts = {}) { this.d('cyl', x, y, z, diameter, h, diameter, color, o); }
  /** cylinder between two points (pipe, cable, strut) */
  pipe(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, diameter: number, color: number, o: DecoOpts = {}) {
    const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0, len = Math.hypot(dx, dy, dz);
    this.d('cyl', (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, diameter, len, diameter, color, { ...o, yaw: Math.atan2(dx, dz), pitch: Math.acos(dy / len) });
  }
  light(x: number, y: number, z: number, color: number, intensity = 30, range = 22) { this.lights.push({ pos: v3(x, y, z), color, intensity, range }); }
  /** glowing lamp head (deco) with an optional real light */
  lamp(x: number, y: number, z: number, color: number, size = 0.5, light = false, intensity = 30, range = 22) {
    this.d('sphere', x, y, z, size, size, size, color, { emissive: color });
    if (light) this.light(x, y - 0.2, z, color, intensity, range);
  }
  /** emissive strip (neon tube / LED) */
  strip(x: number, y: number, z: number, w: number, h: number, dd: number, color: number) { this.dbox(x, y, z, w, h, dd, color, { emissive: color, mat: 'neon' }); }

  /** Steps rising `rise` per step along +dir: solid boxes, so they walk like stairs. dir: 0=+x 1=-x 2=+z 3=-z. (x,z) = foot centre of the lowest step. */
  stairs(x: number, z: number, dir: 0 | 1 | 2 | 3, steps: number, width: number, color: number, rise = 0.25, run = 0.6, baseY = 0, mat: SurfaceKind = 'concrete') {
    for (let i = 0; i < steps; i++) {
      const top = baseY + rise * (i + 1), off = i * run + run / 2;
      const h = top - baseY;
      const cx = x + (dir === 0 ? off : dir === 1 ? -off : 0), cz = z + (dir === 2 ? off : dir === 3 ? -off : 0);
      const w = dir < 2 ? run : width, dd = dir < 2 ? width : run;
      this.box(cx, baseY + h / 2, cz, w, h, dd, color, { mat });
    }
  }

  /** Hollow rectangular building footprint: four walls with optional door gaps. `doors` are [side(0=-z,1=+z,2=-x,3=+x), offset along the wall, width]. */
  room(x0: number, z0: number, x1: number, z1: number, y0: number, h: number, t: number, color: number, mat: SurfaceKind, doors: [0 | 1 | 2 | 3, number, number][] = [], doorH = 3.2) {
    const wall = (side: 0 | 1 | 2 | 3) => {
      const alongX = side < 2, fixed = side === 0 ? z0 : side === 1 ? z1 : side === 2 ? x0 : x1;
      const a = alongX ? x0 : z0, b = alongX ? x1 : z1;
      const gaps = doors.filter((dd) => dd[0] === side).map((dd) => [dd[1] - dd[2] / 2, dd[1] + dd[2] / 2] as const).sort((p, q) => p[0] - q[0]);
      let cur = a;
      const seg = (s: number, e: number) => { if (e - s < 0.01) return; if (alongX) this.slab(s, y0, fixed - t / 2, e, y0 + h, fixed + t / 2, color, { tag: 'wall', mat }); else this.slab(fixed - t / 2, y0, s, fixed + t / 2, y0 + h, e, color, { tag: 'wall', mat }); };
      for (const [g0, g1] of gaps) {
        seg(cur, g0);
        if (h > doorH) { if (alongX) this.slab(g0, y0 + doorH, fixed - t / 2, g1, y0 + h, fixed + t / 2, color, { tag: 'wall', mat }); else this.slab(fixed - t / 2, y0 + doorH, g0, fixed + t / 2, y0 + h, g1, color, { tag: 'wall', mat }); }
        cur = g1;
      }
      seg(cur, b);
    };
    for (const s of [0, 1, 2, 3] as const) wall(s);
  }

  /** Window band painted on a wall (deco): a row of glass panes with frames. axis 'x' means the wall runs along x at fixed z. */
  windows(axis: 'x' | 'z', fixed: number, from: number, to: number, y: number, ph: number, pw: number, gap: number, color: number, lit = 0, faceSign: 1 | -1 = 1) {
    for (let a = from; a + pw <= to + 1e-6; a += pw + gap) {
      const c = a + pw / 2, off = 0.04 * faceSign;
      const emissive = lit && ((Math.floor(a * 7.13 + y * 3.7) % 5) < 2) ? lit : 0;
      if (axis === 'x') { this.dbox(c, y, fixed + off, pw, ph, 0.08, color, { mat: 'glass', emissive }); this.dbox(c, y, fixed + off * 1.6, pw + 0.18, ph + 0.18, 0.05, 0x20242c, { mat: 'metal' }); }
      else { this.dbox(fixed + off, y, c, 0.08, ph, pw, color, { mat: 'glass', emissive }); this.dbox(fixed + off * 1.6, y, c, 0.05, ph + 0.18, pw + 0.18, 0x20242c, { mat: 'metal' }); }
    }
  }

  /** railing along a line: posts + top rail (deco only; pair with an invisible-to-physics edge, i.e. it is NOT a collider) */
  rail(x0: number, y: number, z0: number, x1: number, z1: number, color = 0x30343c, h = 1.1) {
    const len = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.round(len / 2));
    for (let i = 0; i <= n; i++) this.cyl(x0 + (x1 - x0) * i / n, y + h / 2, z0 + (z1 - z0) * i / n, 0.07, h, color, { mat: 'metal' });
    this.pipe(x0, y + h, z0, x1, y + h, z1, 0.08, color, { mat: 'metal' });
    this.pipe(x0, y + h * 0.5, z0, x1, y + h * 0.5, z1, 0.05, color, { mat: 'metal' });
  }

  crate(x: number, y: number, z: number, s: number, color: number, solid = true, yaw = 0) {
    if (solid) this.box(x, y + s / 2, z, s, s, s, color, { mat: 'wood', yaw, tag: 'platform' });
    else this.dbox(x, y + s / 2, z, s, s, s, color, { mat: 'wood', yaw });
    this.dbox(x, y + s / 2, z, s * 1.02, s * 0.08, s * 1.02, 0x3a2a18, { mat: 'wood', yaw });
  }

  /** upright barrel / tank as deco, with a matching square collider if `solid` */
  tank(x: number, y: number, z: number, diameter: number, h: number, color: number, solid = true, mat: SurfaceKind = 'metal') {
    this.cyl(x, y + h / 2, z, diameter, h, color, { mat });
    this.cyl(x, y + h * 0.25, z, diameter * 1.04, 0.1, 0x222222, { mat: 'metal' });
    this.cyl(x, y + h * 0.75, z, diameter * 1.04, 0.1, 0x222222, { mat: 'metal' });
    if (solid) { const s = diameter * 0.8; this.box(x, y + h / 2, z, s, h, s, color, { mat, tag: 'wall' }); }
  }

  /** Outer arena walls (4 sides) of the given half extents and height. */
  perimeter(hx: number, hz: number, h: number, color: number, mat: SurfaceKind = 'concrete', t = 1) {
    this.box(0, h / 2, -hz, hx * 2 + t, h, t, color, { tag: 'wall', mat, grapple: false });
    this.box(0, h / 2, hz, hx * 2 + t, h, t, color, { tag: 'wall', mat, grapple: false });
    this.box(-hx, h / 2, 0, t, h, hz * 2 + t, color, { tag: 'wall', mat, grapple: false });
    this.box(hx, h / 2, 0, t, h, hz * 2 + t, color, { tag: 'wall', mat, grapple: false });
  }

  /**
   * The standard prison: a 6x6 barred cage (bars every 0.75 m, so a 0.7 m player cannot squeeze out) with a roof, a release switch pad 4 m
   * in front of the south bar wall (towards -z) and a beacon pillar. `y0` is the floor height. Needs ~10 x 14 m of flat free ground.
   */
  prison(px: number, pz: number, y0: number, accent = 0xff3355, switchColor = 0x2affc4): PrisonDef {
    const W = 6, H = 4;
    const bar = (x: number, z: number) => this.box(x, y0 + H / 2, z, 0.2, H, 0.2, accent, { tag: 'wall', mat: 'metal', emissive: 0x550011, wallRun: false, grapple: false });
    for (let i = 0; i <= 8; i++) {
      const o = -W / 2 + (i * W) / 8;
      bar(px + o, pz - W / 2); bar(px + o, pz + W / 2);
      if (i > 0 && i < 8) { bar(px - W / 2, pz + o); bar(px + W / 2, pz + o); }
    }
    this.box(px, y0 + H + 0.25, pz, W + 0.6, 0.5, W + 0.6, 0x33111a, { tag: 'wall', mat: 'metal', emissive: 0x220008, wallRun: false, grapple: false });
    this.box(px, y0 + 0.03, pz - W / 2 - 4, 3.2, 0.06, 3.2, switchColor, { tag: 'decor', mat: 'neon', emissive: 0x0aa88a });
    this.box(px, y0 + 2.5, pz - W / 2 - 6.2, 0.4, 5, 0.4, switchColor, { tag: 'decor', mat: 'neon', emissive: 0x19d6a8, grapple: false, wallRun: false });
    this.light(px, y0 + 3.2, pz, accent, 25, 14); this.light(px, y0 + 2, pz - W / 2 - 4, switchColor, 22, 12);
    return {
      cells: [v3(px - 1.6, y0 + 0.1, pz - 1.6), v3(px + 1.6, y0 + 0.1, pz - 1.6), v3(px - 1.6, y0 + 0.1, pz + 1.6), v3(px + 1.6, y0 + 0.1, pz + 1.6)],
      switchPos: v3(px, y0, pz - W / 2 - 4),
      releasePos: v3(px, y0 + 0.1, pz - W / 2 - 7.5),
    };
  }

  finish(meta: Omit<MapDef, 'boxes' | 'deco' | 'lights' | 'portals' | 'zones'> & { shift?: MapDef['shift'] }): MapDef {
    const m: MapDef = { ...meta, boxes: this.boxes };
    if (this.deco.length) m.deco = this.deco;
    if (this.lights.length) m.lights = this.lights;
    if (this.portals.length) m.portals = this.portals;
    if (this.zones.length) m.zones = this.zones;
    return m;
  }
}
