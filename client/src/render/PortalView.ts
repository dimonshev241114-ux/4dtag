import * as THREE from 'three';
import type { PortalDef } from '@4dtag/shared';

const MAX_VIEWS = 2;     // portals rendered through per frame (nearest first)
const MAX_DIST = 55;     // beyond this a portal is a plain glowing pane
const THICK = 0.6;       // the pane is a thin box so the camera near plane can never slip through a gap while crossing

const VERT = 'void main(){ gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }';
const FRAG = `
uniform sampler2D tMap; uniform vec2 uRes; uniform vec3 uColor; uniform float uLive; uniform float uT;
void main(){
  vec2 uv = gl_FragCoord.xy / uRes;
  vec3 c = uColor;
  if (uLive > 0.5) { c = mix(texture2D(tMap, uv).rgb, uColor, 0.07); }
  else { c *= 0.35 + 0.25 * sin(uT * 2.0 + gl_FragCoord.x * 0.02 + gl_FragCoord.y * 0.02); }
  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** Standard Lengyel oblique near-plane clipping: make the camera's near plane coincide with a world plane (normal points to the kept side). */
function obliqueClip(cam: THREE.PerspectiveCamera, nx: number, ny: number, nz: number, px: number, py: number, pz: number) {
  const plane = new THREE.Plane(new THREE.Vector3(nx, ny, nz), -(nx * px + ny * py + nz * pz));
  plane.applyMatrix4(cam.matrixWorldInverse);
  const c = new THREE.Vector4(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
  const m = cam.projectionMatrix.elements;
  const q = new THREE.Vector4(
    (Math.sign(c.x) + m[8]!) / m[0]!, (Math.sign(c.y) + m[9]!) / m[5]!, -1, (1 + m[10]!) / m[14]!,
  );
  c.multiplyScalar(2 / c.dot(q));
  m[2] = c.x; m[6] = c.y; m[10] = c.z + 1 - 0.003; m[14] = c.w;
}

interface Pane { def: PortalDef; mesh: THREE.Mesh; mat: THREE.ShaderMaterial; frame: THREE.Matrix4 }

/**
 * Draws every active portal as a live view of where it leads. Per frame, the nearest visible portals get a virtual camera
 * placed exactly where the player would stand if they walked through (same transform the movement sim applies), rendered to a
 * half-resolution texture that the pane samples in screen space. One level deep: panes are hidden while rendering the view.
 */
export class PortalView {
  readonly group = new THREE.Group();
  private panes = new Map<string, Pane>();
  private rts: THREE.WebGLRenderTarget[] = [];
  private vcam = new THREE.PerspectiveCamera();
  private geo = new THREE.BoxGeometry(1, 1, 1);
  private frustum = new THREE.Frustum();
  private pv = new THREE.Matrix4();
  private all: PortalDef[] = [];
  private active = new Set<string>();
  private res = new THREE.Vector2(1, 1);
  /** how many portals were drawn through last frame (diagnostics / tests) */
  liveCount = 0;
  /** quality knobs (set by the renderer): how many portals are drawn through, and at what fraction of screen resolution */
  maxViews = MAX_VIEWS; resScale = 0.5;

  constructor(private gl: THREE.WebGLRenderer, portals: PortalDef[]) {
    this.all = portals;
    for (let i = 0; i < MAX_VIEWS; i++) {
      this.rts.push(new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, depthBuffer: true, samples: 0 }));
    }
    for (const def of portals) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide, fog: false,
        uniforms: { tMap: { value: null }, uRes: { value: this.res }, uColor: { value: new THREE.Color(def.color) }, uLive: { value: 0 }, uT: { value: 0 } },
      });
      const mesh = new THREE.Mesh(this.geo, mat);
      mesh.scale.set(def.w - 0.02, def.h - 0.02, THICK);
      mesh.position.set(def.pos.x, def.pos.y, def.pos.z);
      mesh.rotation.y = def.yaw + Math.PI; // local +z = the portal's front
      mesh.updateMatrixWorld();
      const frame = new THREE.Matrix4().compose(mesh.position, mesh.quaternion, new THREE.Vector3(1, 1, 1));
      this.group.add(mesh);
      this.panes.set(def.id, { def, mesh, mat, frame });
    }
  }

  /** Which portals exist right now (depends on the dimension). */
  setActive(ids: string[]) {
    this.active = new Set(ids);
    for (const [id, p] of this.panes) p.mesh.visible = this.active.has(id);
  }

  /** The camera position the portal view uses, for tests: where a viewer at `world` appears when seen through portal `id`. */
  exitTransform(id: string): THREE.Matrix4 | null {
    const P = this.panes.get(id); const X = P && this.panes.get(P.def.link);
    if (!P || !X) return null;
    const flip = new THREE.Matrix4().makeRotationY(Math.PI);
    return new THREE.Matrix4().copy(X.frame).multiply(flip).multiply(P.frame.clone().invert());
  }

  render(scene: THREE.Scene, cam: THREE.PerspectiveCamera, time: number) {
    this.liveCount = 0;
    const size = this.gl.getDrawingBufferSize(new THREE.Vector2());
    this.res.copy(size);
    for (const p of this.panes.values()) { p.mat.uniforms.uT!.value = time; p.mat.uniforms.uLive!.value = 0; }
    if (this.active.size === 0) return;

    cam.updateMatrixWorld();
    this.pv.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.pv);
    const cp = cam.position;
    const cands: { p: Pane; d: number }[] = [];
    for (const p of this.panes.values()) {
      if (!this.active.has(p.def.id) || !this.panes.has(p.def.link)) continue;
      const D = p.def;
      const nx = -Math.sin(D.yaw), nz = -Math.cos(D.yaw);
      const side = (cp.x - D.pos.x) * nx + (cp.z - D.pos.z) * nz;
      const dist = Math.hypot(cp.x - D.pos.x, cp.y - D.pos.y, cp.z - D.pos.z);
      p.mesh.visible = side > -THICK * 0.5 - 0.05;  // seen from behind a portal is just a wall
      if (!p.mesh.visible || dist > MAX_DIST || side < -0.05) continue;
      if (!this.frustum.intersectsSphere(new THREE.Sphere(new THREE.Vector3(D.pos.x, D.pos.y, D.pos.z), Math.hypot(D.w, D.h) / 2 + 0.5))) continue;
      cands.push({ p, d: dist });
    }
    cands.sort((a, b) => a.d - b.d);
    const use = cands.slice(0, this.maxViews);
    if (!use.length) return;

    const w = Math.max(2, Math.floor(size.x * this.resScale)), h = Math.max(2, Math.floor(size.y * this.resScale));
    const prevTarget = this.gl.getRenderTarget();
    const prevShadowAuto = this.gl.shadowMap.autoUpdate;
    const xr = this.gl.xr.enabled; this.gl.xr.enabled = false;
    const hidden: THREE.Mesh[] = [];
    for (const p of this.panes.values()) if (p.mesh.visible) { p.mesh.visible = false; hidden.push(p.mesh); }

    use.forEach(({ p }, i) => {
      const rt = this.rts[i]!;
      if (rt.width !== w || rt.height !== h) rt.setSize(w, h);
      const X = this.panes.get(p.def.link)!;
      const M = this.exitTransform(p.def.id)!;
      const v = this.vcam;
      v.fov = cam.fov; v.aspect = cam.aspect; v.near = cam.near; v.far = cam.far;
      v.updateProjectionMatrix();
      v.matrixWorld.copy(M).multiply(cam.matrixWorld);
      v.matrixWorld.decompose(v.position, v.quaternion, v.scale);
      v.matrixWorldInverse.copy(v.matrixWorld).invert();
      const D = X.def;
      obliqueClip(v, -Math.sin(D.yaw), 0, -Math.cos(D.yaw), D.pos.x, D.pos.y, D.pos.z);
      this.gl.shadowMap.autoUpdate = i === 0 ? prevShadowAuto : false; // shadows are computed once per frame, not per view
      this.gl.setRenderTarget(rt);
      this.gl.clear();
      this.gl.render(scene, v);
      p.mat.uniforms.tMap!.value = rt.texture;
      p.mat.uniforms.uLive!.value = 1;
      this.liveCount++;
    });
    this.gl.shadowMap.autoUpdate = false; // the main pass reuses the shadow map made above
    this.gl.setRenderTarget(prevTarget);
    this.gl.xr.enabled = xr;
    for (const m of hidden) m.visible = true;
    // re-hide panes that were culled as seen-from-behind
    for (const p of this.panes.values()) {
      const D = p.def; const nx = -Math.sin(D.yaw), nz = -Math.cos(D.yaw);
      if (this.active.has(D.id)) p.mesh.visible = (cp.x - D.pos.x) * nx + (cp.z - D.pos.z) * nz > -THICK * 0.5 - 0.05;
    }
    this.restoreShadow = prevShadowAuto;
  }
  private restoreShadow = true;
  /** call after the main render */
  endFrame() { this.gl.shadowMap.autoUpdate = this.restoreShadow; }

  dispose() {
    this.rts.forEach((r) => r.dispose());
    this.geo.dispose();
    for (const p of this.panes.values()) p.mat.dispose();
  }
}
