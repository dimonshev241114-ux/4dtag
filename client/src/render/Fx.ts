import * as THREE from 'three';

interface Beam { mesh: THREE.Mesh; life: number; max: number }
interface Burst { mesh: THREE.Mesh; life: number; max: number; size: number }

/** Short-lived one-shot effects: gadget beams and bursts. Everything is pooled-by-disposal, nothing outlives dispose(). */
export class Fx {
  readonly group = new THREE.Group();
  private beams: Beam[] = [];
  private bursts: Burst[] = [];
  private up = new THREE.Vector3(0, 1, 0);
  private beamGeo = new THREE.CylinderGeometry(0.05, 0.05, 1, 8, 1, true);
  private ringGeo = new THREE.RingGeometry(0.6, 1, 32);

  /** A glowing beam between two world points (freeze gun). */
  beam(a: number[], b: number[], color: number, seconds = 0.35) {
    const A = new THREE.Vector3(a[0], a[1], a[2]), B = new THREE.Vector3(b[0], b[1], b[2]);
    const len = A.distanceTo(B); if (len < 0.01) return;
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending });
    const m = new THREE.Mesh(this.beamGeo, mat);
    m.position.copy(A).add(B).multiplyScalar(0.5);
    m.quaternion.setFromUnitVectors(this.up, B.clone().sub(A).normalize());
    m.scale.set(1, len, 1);
    this.group.add(m); this.beams.push({ mesh: m, life: seconds, max: seconds });
  }

  /** An expanding ring + flash at a point (teleport, decoy pop). */
  burst(p: number[], color: number, size = 2.2, seconds = 0.5) {
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
    const m = new THREE.Mesh(this.ringGeo, mat);
    m.position.set(p[0]!, p[1]!, p[2]!); m.rotation.x = -Math.PI / 2;
    this.group.add(m); this.bursts.push({ mesh: m, life: seconds, max: seconds, size });
    // a second, vertical ring makes it read from any angle
    const m2 = new THREE.Mesh(this.ringGeo, mat.clone());
    m2.position.copy(m.position);
    this.group.add(m2); this.bursts.push({ mesh: m2, life: seconds, max: seconds, size });
  }

  update(dt: number, camera: THREE.Camera) {
    for (let i = this.beams.length - 1; i >= 0; i--) {
      const b = this.beams[i]!; b.life -= dt;
      (b.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, b.life / b.max) * 0.9;
      b.mesh.scale.x = b.mesh.scale.z = 1 + (1 - b.life / b.max) * 1.5;
      if (b.life <= 0) { this.group.remove(b.mesh); (b.mesh.material as THREE.Material).dispose(); this.beams.splice(i, 1); }
    }
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const b = this.bursts[i]!; b.life -= dt;
      const k = 1 - Math.max(0, b.life) / b.max;
      b.mesh.scale.setScalar(0.3 + k * b.size);
      (b.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - k) * 0.9;
      if (i % 2 === 1) b.mesh.lookAt(camera.position); // the second ring of each pair faces the viewer
      if (b.life <= 0) { this.group.remove(b.mesh); (b.mesh.material as THREE.Material).dispose(); this.bursts.splice(i, 1); }
    }
  }

  dispose() {
    for (const b of this.beams) (b.mesh.material as THREE.Material).dispose();
    for (const b of this.bursts) (b.mesh.material as THREE.Material).dispose();
    this.beams = []; this.bursts = [];
    this.group.clear();
    this.beamGeo.dispose(); this.ringGeo.dispose();
  }
}
