import type { MapDef } from '@4dtag/shared';

export interface MiniDot { x: number; z: number; color: string; tagger?: boolean }
const SIZE = 190, RADIUS = 34;   // canvas px, metres shown from the centre to the edge

/** Round, player-centred top-down minimap. The map is rasterised once; each frame only draws a rotated window of it. */
export class Minimap {
  readonly canvas = document.createElement('canvas');
  private ctx: CanvasRenderingContext2D;
  private stat = document.createElement('canvas');
  private minX = 0; private minZ = 0; private w = 1; private d = 1;
  private last = 0;

  constructor(private map: MapDef) {
    this.canvas.id = 'minimap'; this.canvas.width = SIZE; this.canvas.height = SIZE;
    this.ctx = this.canvas.getContext('2d')!;
    this.bake();
  }

  private bake() {
    const boxes = this.map.boxes;
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const b of boxes) {
      const r = Math.hypot(b.size.x, b.size.z) / 2;
      x0 = Math.min(x0, b.pos.x - r); x1 = Math.max(x1, b.pos.x + r); z0 = Math.min(z0, b.pos.z - r); z1 = Math.max(z1, b.pos.z + r);
    }
    if (!isFinite(x0)) { x0 = z0 = -50; x1 = z1 = 50; }
    this.minX = x0; this.minZ = z0; this.w = x1 - x0; this.d = z1 - z0;
    const ppm = Math.min(3, 1400 / Math.max(this.w, this.d));
    this.stat.width = Math.max(2, Math.ceil(this.w * ppm)); this.stat.height = Math.max(2, Math.ceil(this.d * ppm));
    const c = this.stat.getContext('2d')!;
    c.scale(ppm, ppm); c.translate(-x0, -z0);
    // low things first so tall structures end up on top
    const order = boxes.filter((b) => b.tag !== 'decor' || b.size.y > 1.5).sort((a, b) => (a.pos.y + a.size.y / 2) - (b.pos.y + b.size.y / 2));
    for (const b of order) {
      const top = b.pos.y + b.size.y / 2;
      let col: string;
      if (b.tag === 'floor') col = '#16223d';
      else if (b.tag === 'wall') col = shade(0x5f6f93, top);
      else col = shade(0x8397c4, top);
      c.save(); c.translate(b.pos.x, b.pos.z); c.rotate(-(b.yaw ?? 0));
      c.globalAlpha = b.dim !== undefined ? 0.55 : 1;
      c.fillStyle = col; c.fillRect(-b.size.x / 2, -b.size.z / 2, b.size.x, b.size.z);
      c.restore();
    }
  }

  /** me = local position / yaw (radians); others = visible players; spectating hides nothing extra (server already filters). */
  draw(me: { x: number; z: number; yaw: number }, others: MiniDot[], now: number) {
    if (now - this.last < 60) return;
    this.last = now;
    const c = this.ctx, zoom = SIZE / 2 / RADIUS, h = SIZE / 2;
    c.clearRect(0, 0, SIZE, SIZE);
    c.save();
    c.beginPath(); c.arc(h, h, h - 1, 0, Math.PI * 2); c.clip();
    c.fillStyle = '#080b16'; c.fillRect(0, 0, SIZE, SIZE);
    c.translate(h, h); c.rotate(me.yaw); c.scale(zoom, zoom); c.translate(-me.x, -me.z);
    c.imageSmoothingEnabled = true;
    c.drawImage(this.stat, this.minX, this.minZ, this.w, this.d);
    c.restore();

    const toScreen = (x: number, z: number) => {
      const dx = x - me.x, dz = z - me.z, cs = Math.cos(me.yaw), sn = Math.sin(me.yaw);
      return { sx: (dx * cs - dz * sn) * zoom, sy: (dx * sn + dz * cs) * zoom };
    };
    const dot = (x: number, z: number, color: string, r: number, clamp: boolean, ring = false) => {
      let { sx, sy } = toScreen(x, z);
      const len = Math.hypot(sx, sy), lim = h - 8;
      if (len > lim) { if (!clamp) return; sx = sx / len * lim; sy = sy / len * lim; }
      c.beginPath(); c.arc(h + sx, h + sy, r, 0, Math.PI * 2);
      if (ring) { c.lineWidth = 2; c.strokeStyle = color; c.stroke(); } else { c.fillStyle = color; c.fill(); c.lineWidth = 1; c.strokeStyle = 'rgba(0,0,0,.7)'; c.stroke(); }
    };
    const pr = this.map.prison;
    const sw = pr.switchPos;
    dot(sw.x, sw.z, '#2affc4', 5, true, true);
    const cell = pr.cells[0];
    if (cell) dot(cell.x, cell.z, '#ff3355', 5, true, true);
    for (const o of others) dot(o.x, o.z, o.tagger ? '#ff3355' : o.color, o.tagger ? 6 : 4.5, !!o.tagger);
    // me: arrow pointing up
    c.fillStyle = '#ffffff'; c.strokeStyle = 'rgba(0,0,0,.8)'; c.lineWidth = 1.5;
    c.beginPath(); c.moveTo(h, h - 8); c.lineTo(h + 5.5, h + 6); c.lineTo(h, h + 3); c.lineTo(h - 5.5, h + 6); c.closePath(); c.fill(); c.stroke();
  }

  dispose() { this.canvas.remove(); }
}

function shade(base: number, top: number): string {
  const k = 0.75 + Math.min(0.5, Math.max(0, top) / 40);
  const r = Math.min(255, ((base >> 16) & 255) * k) | 0, g = Math.min(255, ((base >> 8) & 255) * k) | 0, b = Math.min(255, (base & 255) * k) | 0;
  return `rgb(${r},${g},${b})`;
}
