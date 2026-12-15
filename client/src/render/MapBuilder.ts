import * as THREE from 'three';
import type { MapDef, PortalDef, GravityZone, SurfaceKind, BoxDef, DecoDef } from '@4dtag/shared';
import { surfaceMaterial } from './Surfaces';

const DEFAULT_KIND: Record<NonNullable<BoxDef['tag']>, SurfaceKind> = { floor: 'panel', wall: 'panel', platform: 'panel', decor: 'panel' };

/** Collects many boxes that share a material into one InstancedMesh (one draw call). */
class Batch {
  readonly items: { m: THREE.Matrix4; c: THREE.Color }[] = [];
  constructor(readonly geo: THREE.BufferGeometry, readonly mat: THREE.Material, readonly cast: boolean) {}
  build(): THREE.InstancedMesh | null {
    if (!this.items.length) return null;
    const im = new THREE.InstancedMesh(this.geo, this.mat, this.items.length);
    this.items.forEach((it, i) => { im.setMatrixAt(i, it.m); im.setColorAt(i, it.c); });
    im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.castShadow = this.cast; im.receiveShadow = true;
    im.computeBoundingSphere();
    return im;
  }
}

/** Builds renderable meshes from the same BoxDef data the physics uses, plus visual-only deco. Returns a group; call dispose() on teardown. */
export class MapBuilder {
  readonly group = new THREE.Group();
  private geos: THREE.BufferGeometry[] = [];
  private mats: THREE.Material[] = [];
  private matCache = new Map<string, THREE.Material>();
  /** boxes that exist in only one dimension: solid mesh (animated in/out) + a ghost shown shortly before they appear */
  private dimMeshes: { mesh: THREE.Mesh; ghost: THREE.Mesh; dim: 0 | 1; t: number; sy: number }[] = [];
  readonly portals: PortalDef[];
  private zoneMats: THREE.ShaderMaterial[] = [];
  private zoneObjs: { obj: THREE.Object3D; zone: GravityZone }[] = [];
  private dimension: 0 | 1 = 0;
  private ghostMat = new THREE.MeshBasicMaterial({ color: 0xff3d9a, transparent: true, opacity: 0.2, depthWrite: false, blending: THREE.AdditiveBlending });
  private unitBox = new THREE.BoxGeometry(1, 1, 1);
  private unitCyl = new THREE.CylinderGeometry(0.5, 0.5, 1, 18);
  private unitCone = new THREE.ConeGeometry(0.5, 1, 18);
  private unitSphere = new THREE.SphereGeometry(0.5, 18, 12);
  /** stats for tests / quality settings */
  drawBatches = 0; instanceCount = 0;

  get mapDef() { return this.map; }

  private material(kind: SurfaceKind, emissive: number): THREE.Material {
    const key = kind + '|' + emissive;
    let m = this.matCache.get(key);
    if (!m) { m = surfaceMaterial(kind, emissive); this.matCache.set(key, m); this.mats.push(m); }
    return m;
  }

  constructor(private map: MapDef) {
    this.portals = map.portals ?? [];
    this.geos.push(this.unitBox, this.unitCyl, this.unitCone, this.unitSphere);
    const batches = new Map<string, Batch>();
    const batch = (geo: THREE.BufferGeometry, gk: string, kind: SurfaceKind, emissive: number, cast: boolean) => {
      const key = `${gk}|${kind}|${emissive}|${cast}`;
      let b = batches.get(key);
      if (!b) { b = new Batch(geo, this.material(kind, emissive), cast); batches.set(key, b); }
      return b;
    };
    const q = new THREE.Quaternion(), e = new THREE.Euler(0, 0, 0, 'YXZ'), p = new THREE.Vector3(), sc = new THREE.Vector3();

    for (const b of map.boxes) {
      const kind: SurfaceKind = b.mat ?? DEFAULT_KIND[b.tag ?? 'platform'];
      const em = b.emissive ?? 0;
      const cast = b.tag !== 'floor' && kind !== 'glass';
      if (b.dim !== undefined) {
        // dimension boxes animate in and out, so each is its own mesh
        const mesh = new THREE.Mesh(this.unitBox, this.material(kind, em));
        mesh.position.set(b.pos.x, b.pos.y, b.pos.z); mesh.scale.set(b.size.x, b.size.y, b.size.z);
        if (b.yaw) mesh.rotation.y = b.yaw;
        mesh.castShadow = cast; mesh.receiveShadow = true;
        mesh.updateMatrixWorld();
        mesh.material = this.tinted(kind, em, b.color);
        this.group.add(mesh);
        const ghost = new THREE.Mesh(this.unitBox, this.ghostMat);
        ghost.position.copy(mesh.position); ghost.scale.copy(mesh.scale); ghost.rotation.copy(mesh.rotation); ghost.visible = false;
        this.group.add(ghost);
        this.dimMeshes.push({ mesh, ghost, dim: b.dim, t: b.dim === 0 ? 1 : 0, sy: b.size.y });
        continue;
      }
      e.set(0, b.yaw ?? 0, 0); q.setFromEuler(e); p.set(b.pos.x, b.pos.y, b.pos.z); sc.set(b.size.x, b.size.y, b.size.z);
      batch(this.unitBox, 'box', kind, em, cast).items.push({ m: new THREE.Matrix4().compose(p, q, sc), c: new THREE.Color(b.color) });
    }
    for (const d of map.deco ?? []) this.addDeco(d, batch, q, e, p, sc);
    for (const b of batches.values()) {
      const im = b.build(); if (!im) continue;
      this.group.add(im); this.drawBatches++; this.instanceCount += b.items.length;
    }
    for (const z of map.zones ?? []) this.addZone(z);
    for (const l of (map.lights ?? []).slice(0, 12)) {
      const pl = new THREE.PointLight(l.color, l.intensity, l.range, 2); pl.position.set(l.pos.x, l.pos.y, l.pos.z); this.group.add(pl);
    }
    this.setDimension(0, true);
  }

  /** dimension boxes cannot use per-instance colour, so they get a material tinted with the box colour */
  private tinted(kind: SurfaceKind, emissive: number, color: number): THREE.Material {
    const key = `t|${kind}|${emissive}|${color}`;
    let m = this.matCache.get(key);
    if (!m) { const s = surfaceMaterial(kind, emissive) as THREE.MeshStandardMaterial; s.color.set(color); m = s; this.matCache.set(key, m); this.mats.push(m); }
    return m;
  }

  private addDeco(d: DecoDef, batch: (geo: THREE.BufferGeometry, gk: string, kind: SurfaceKind, emissive: number, cast: boolean) => Batch,
    q: THREE.Quaternion, e: THREE.Euler, p: THREE.Vector3, sc: THREE.Vector3) {
    const geo = d.shape === 'box' ? this.unitBox : d.shape === 'cyl' ? this.unitCyl : d.shape === 'cone' ? this.unitCone : this.unitSphere;
    const kind: SurfaceKind = d.mat ?? (d.emissive ? 'neon' : 'metal');
    const cast = Math.min(d.size.x, d.size.y, d.size.z) > 0.35 && kind !== 'glass' && !d.emissive;
    e.set(d.pitch ?? 0, d.yaw ?? 0, d.roll ?? 0, 'YXZ'); q.setFromEuler(e); p.set(d.pos.x, d.pos.y, d.pos.z); sc.set(d.size.x, d.size.y, d.size.z);
    batch(geo, d.shape, kind, d.emissive ?? 0, cast).items.push({ m: new THREE.Matrix4().compose(p, q, sc), c: new THREE.Color(d.color) });
  }

  private addZone(z: GravityZone) {
    const sx = z.max.x - z.min.x, sy = z.max.y - z.min.y, sz = z.max.z - z.min.z;
    const geo = new THREE.BoxGeometry(sx, sy, sz);
    const up = z.scale < 0 ? 1 : z.scale < 1 ? 0.5 : -0.8; // stripes drift up for updrafts and moon, down for heavy gravity
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false,
      uniforms: { uT: { value: 0 }, uC: { value: new THREE.Color(z.color) }, uDir: { value: up } },
      vertexShader: 'varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: 'varying vec3 vW; uniform float uT; uniform vec3 uC; uniform float uDir; void main(){ float s = 0.5 + 0.5 * sin(vW.y * 2.4 - uT * 2.6 * uDir); gl_FragColor = vec4(uC, 0.035 + 0.075 * s * s); }',
    });
    const box = new THREE.Mesh(geo, mat);
    box.position.set((z.min.x + z.max.x) / 2, (z.min.y + z.max.y) / 2, (z.min.z + z.max.z) / 2);
    box.renderOrder = 5;
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: z.color, transparent: true, opacity: 0.55, fog: false }));
    box.add(edges);
    this.group.add(box);
    this.geos.push(geo, edges.geometry); this.mats.push(mat, edges.material as THREE.Material);
    this.zoneMats.push(mat);
    this.zoneObjs.push({ obj: box, zone: z });
  }

  /** Switch which dimension's geometry is shown. `instant` skips the grow/shrink animation. */
  setDimension(d: 0 | 1, instant = false) {
    this.dimension = d;
    if (instant) for (const m of this.dimMeshes) { m.t = m.dim === d ? 1 : 0; this.applyDim(m); }
    for (const o of this.zoneObjs) o.obj.visible = o.zone.dim === undefined || o.zone.dim === d;
  }

  private applyDim(m: { mesh: THREE.Mesh; t: number; sy: number }) {
    m.mesh.visible = m.t > 0.001;
    const e = m.t * m.t * (3 - 2 * m.t);
    m.mesh.scale.y = Math.max(e, 0.001) * m.sy; // grow vertically from the box centre; bottoms stay roughly believable at 0.35 s
  }

  /** Per-frame: finish dimension animations, pulse the ghost of what is about to appear while `warning`, animate gravity zones. */
  update(dt: number, time: number, warning: boolean) {
    for (const m of this.dimMeshes) {
      const target = m.dim === this.dimension ? 1 : 0;
      if (m.t !== target) { m.t = target > m.t ? Math.min(1, m.t + dt / 0.35) : Math.max(0, m.t - dt / 0.35); this.applyDim(m); }
      m.ghost.visible = warning && m.dim !== this.dimension;
    }
    this.ghostMat.opacity = 0.12 + 0.16 * (0.5 + 0.5 * Math.sin(time * 9));
    for (const z of this.zoneMats) z.uniforms.uT!.value = time;
  }

  dispose() {
    this.geos.forEach((g) => g.dispose());
    this.mats.forEach((m) => m.dispose());
    this.ghostMat.dispose();
  }
}
