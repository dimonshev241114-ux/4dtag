import * as THREE from 'three';
import { GADGET_TUNING as T, type GadgetId } from '@4dtag/shared';

const COLORS: Partial<Record<GadgetId, number>> = { flash: 0xffffff, smoke: 0xaab4c4, emp: 0x4aa8ff, cryo: 0x9fe8ff };
interface Nade { g: GadgetId; by: number; mesh: THREE.Mesh; vx: number; vy: number; vz: number; landed: boolean; age: number; light: THREE.PointLight | null }
interface Cloud { group: THREE.Group; mats: THREE.Material[]; life: number; max: number; kind: 'smoke' | 'cryo'; spin: number }

/**
 * Cosmetic side of grenades. The server owns the real simulation; here a thrown grenade flies on the same ballistic
 * curve until the server says where it really landed, and smoke / cryo fields are drawn for their duration.
 */
export class Grenades {
  readonly group = new THREE.Group();
  private nades: Nade[] = [];
  private clouds: Cloud[] = [];
  private ball = new THREE.SphereGeometry(0.13, 14, 10);
  private puff = new THREE.SphereGeometry(1, 20, 14);
  private disc = new THREE.CylinderGeometry(1, 1, 0.12, 40, 1);
  private ring = new THREE.TorusGeometry(1, 0.04, 8, 48);

  throw(g: GadgetId, by: number, a: number[], v: number[]) {
    const mat = new THREE.MeshStandardMaterial({ color: COLORS[g] ?? 0xffffff, emissive: COLORS[g] ?? 0xffffff, emissiveIntensity: g === 'flash' ? 1.4 : 0.7, roughness: 0.4 });
    const mesh = new THREE.Mesh(this.ball, mat);
    mesh.position.set(a[0]!, a[1]!, a[2]!);
    this.group.add(mesh);
    this.nades.push({ g, by, mesh, vx: v[0]!, vy: v[1]!, vz: v[2]!, landed: false, age: 0, light: null });
  }

  land(g: GadgetId, by: number, a: number[]) {
    const n = this.nades.find((x) => x.g === g && x.by === by && !x.landed);
    if (!n) return;
    n.landed = true; n.mesh.position.set(a[0]!, a[1]!, a[2]!);
  }

  burst(g: GadgetId, by: number, a: number[], radius: number, seconds: number) {
    const i = this.nades.findIndex((x) => x.g === g && x.by === by);
    if (i >= 0) this.removeNade(i);
    if (g === 'smoke') this.cloud('smoke', a, radius, seconds, 0x9aa3b4, 0.88);
    else if (g === 'cryo') this.cloud('cryo', a, radius, seconds, 0x8fe3ff, 0.45);
  }

  private cloud(kind: 'smoke' | 'cryo', a: number[], r: number, secs: number, color: number, opacity: number) {
    const group = new THREE.Group(); group.position.set(a[0]!, a[1]!, a[2]!);
    const mats: THREE.Material[] = [];
    const mk = (op: number) => { const m = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: op, depthWrite: false, side: THREE.DoubleSide, fog: false }); mats.push(m); return m; };
    if (kind === 'smoke') {
      // one big soft core plus lumpy puffs so the edge is not a perfect ball
      const core = new THREE.Mesh(this.puff, mk(opacity)); core.scale.setScalar(r * 0.92); group.add(core);
      for (let i = 0; i < 7; i++) {
        const p = new THREE.Mesh(this.puff, mk(opacity * 0.85)), ang = (i / 7) * Math.PI * 2;
        p.position.set(Math.cos(ang) * r * 0.5, (Math.random() - 0.3) * r * 0.4, Math.sin(ang) * r * 0.5); p.scale.setScalar(r * (0.45 + Math.random() * 0.2)); group.add(p);
      }
    } else {
      const d = new THREE.Mesh(this.disc, mk(0.28)); d.scale.set(r, 1, r); d.position.y = 0.06; group.add(d);
      const rg = new THREE.Mesh(this.ring, mk(0.85)); rg.rotation.x = Math.PI / 2; rg.scale.setScalar(r); rg.position.y = 0.1; group.add(rg);
      const dome = new THREE.Mesh(this.puff, mk(0.1)); dome.scale.set(r, r * 0.6, r); group.add(dome);
    }
    this.group.add(group);
    this.clouds.push({ group, mats, life: secs, max: secs, kind, spin: Math.random() * 6 });
  }

  update(dt: number) {
    for (let i = this.nades.length - 1; i >= 0; i--) {
      const n = this.nades[i]!;
      n.age += dt;
      if (!n.landed) {
        n.vy -= T.grenade.gravity * dt;
        n.mesh.position.x += n.vx * dt; n.mesh.position.y += n.vy * dt; n.mesh.position.z += n.vz * dt;
        n.mesh.rotation.x += dt * 9; n.mesh.rotation.z += dt * 6;
        if (n.age > 6) this.removeNade(i);
      } else {
        // blinking beacon while it waits to go off
        const on = Math.floor(n.age * 8) % 2 === 0;
        (n.mesh.material as THREE.MeshStandardMaterial).emissiveIntensity = on ? 2.2 : 0.3;
      }
    }
    for (let i = this.clouds.length - 1; i >= 0; i--) {
      const c = this.clouds[i]!;
      c.life -= dt;
      const t = Math.max(0, c.life / c.max), grow = Math.min(1, (c.max - c.life) / 0.6), fade = Math.min(1, c.life / 1.5);
      c.spin += dt * 0.25;
      c.group.scale.setScalar(0.4 + 0.6 * grow);
      if (c.kind === 'smoke') c.group.rotation.y = c.spin;
      c.mats.forEach((m, k) => { const base = (m.userData.base ??= (m as THREE.MeshBasicMaterial).opacity) as number; (m as THREE.MeshBasicMaterial).opacity = base * fade * (c.kind === 'smoke' ? 1 : 0.7 + 0.3 * t) * (k < 0 ? 0 : 1); });
      if (c.life <= 0) { this.group.remove(c.group); c.mats.forEach((m) => m.dispose()); this.clouds.splice(i, 1); }
    }
  }

  private removeNade(i: number) {
    const n = this.nades[i]!;
    this.group.remove(n.mesh); (n.mesh.material as THREE.Material).dispose();
    this.nades.splice(i, 1);
  }

  dispose() {
    for (let i = this.nades.length - 1; i >= 0; i--) this.removeNade(i);
    for (const c of this.clouds) { this.group.remove(c.group); c.mats.forEach((m) => m.dispose()); }
    this.clouds = [];
    this.ball.dispose(); this.puff.dispose(); this.disc.dispose(); this.ring.dispose();
  }
}
