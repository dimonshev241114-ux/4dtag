import * as THREE from 'three';
import type { HookState } from '@4dtag/shared';

/** Grappling-hook visuals: glowing tip + rope. Pure view; reads HookState only. */
export class HookView {
  readonly group = new THREE.Group();
  private tip: THREE.Mesh;
  private rope: THREE.Mesh;
  private ring: THREE.Mesh;
  private ringT = 1;
  private lastPhase = 0;
  private up = new THREE.Vector3(0, 1, 0);
  private a = new THREE.Vector3(); private b = new THREE.Vector3(); private d = new THREE.Vector3();

  constructor() {
    const glow = new THREE.MeshStandardMaterial({ color: 0x4cf2ff, emissive: 0x4cf2ff, emissiveIntensity: 2.2, roughness: 0.3 });
    this.tip = new THREE.Mesh(new THREE.OctahedronGeometry(0.16, 0), glow);
    this.rope = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 1, 6, 1, true), new THREE.MeshBasicMaterial({ color: 0x9ff8ff, transparent: true, opacity: 0.9 }));
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.2, 0.28, 24), new THREE.MeshBasicMaterial({ color: 0x4cf2ff, transparent: true, side: THREE.DoubleSide, depthWrite: false }));
    this.group.add(this.tip, this.rope, this.ring);
    this.group.visible = false;
  }

  /** hand = world position the rope leaves from (first-person: slightly right/below the camera). */
  update(h: HookState, hand: THREE.Vector3, camera: THREE.Camera, dt: number) {
    if (h.phase === 2 && this.lastPhase !== 2) { this.ringT = 0; }
    this.lastPhase = h.phase;
    this.ringT = Math.min(1, this.ringT + dt * 3.2);

    const showRing = this.ringT < 1;
    this.ring.visible = showRing;
    const active = h.phase !== 0;
    this.tip.visible = this.rope.visible = active;
    this.group.visible = active || showRing;
    if (active) {
      this.b.set(h.ox + h.dx * h.travelled, h.oy + h.dy * h.travelled, h.oz + h.dz * h.travelled);
      this.a.copy(hand);
      this.d.subVectors(this.b, this.a);
      const len = Math.max(0.001, this.d.length());
      this.rope.position.copy(this.a).addScaledVector(this.d, 0.5);
      this.rope.scale.set(1, len, 1);
      this.rope.quaternion.setFromUnitVectors(this.up, this.d.multiplyScalar(1 / len));
      this.tip.position.copy(this.b);
      this.tip.rotation.y += dt * 9; this.tip.rotation.x += dt * 5;
      (this.rope.material as THREE.MeshBasicMaterial).opacity = h.phase === 2 ? 0.95 : 0.6;
    }
    if (showRing) {
      this.ring.position.set(h.ox + h.dx * h.total, h.oy + h.dy * h.total, h.oz + h.dz * h.total);
      this.ring.lookAt(camera.position);
      const k = 0.5 + this.ringT * 2.2;
      this.ring.scale.set(k, k, k);
      (this.ring.material as THREE.MeshBasicMaterial).opacity = 1 - this.ringT;
    }
  }

  dispose() {
    this.group.traverse((o) => { const m = o as THREE.Mesh; if (m.geometry) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } });
  }
}
