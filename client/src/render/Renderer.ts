import * as THREE from 'three';
import { PhaseFx } from './PhaseFx';
import type { MapDef } from '@4dtag/shared';
import { MapBuilder } from './MapBuilder';
import { PortalView } from './PortalView';
import type { ViewModel } from './ViewModel';

export type Quality = 'low' | 'medium' | 'high' | 'ultra';
interface QualityDef { dprCap: number; scale: number; shadow: number; portals: number; portalRes: number; far: number; fogMul: number }
export const QUALITY: Record<Quality, QualityDef> = {
  low: { dprCap: 1, scale: 0.65, shadow: 0, portals: 1, portalRes: 0.3, far: 220, fogMul: 0.75 },
  medium: { dprCap: 1, scale: 0.85, shadow: 1024, portals: 1, portalRes: 0.4, far: 380, fogMul: 0.9 },
  high: { dprCap: 1.5, scale: 1, shadow: 2048, portals: 2, portalRes: 0.5, far: 600, fogMul: 1 },
  ultra: { dprCap: 2, scale: 1, shadow: 4096, portals: 2, portalRes: 0.75, far: 600, fogMul: 1 },
};

/** Owns the WebGL renderer, scene, lights, sky and camera. Knows nothing about game rules. */
export class Renderer {
  readonly gl: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(85, 1, 0.05, 600);
  private sun = new THREE.DirectionalLight(0xfff1dd, 2.6);
  private sky?: THREE.Mesh;
  private sunOffset = new THREE.Vector3(40, 70, 25);
  private mapBuilder?: MapBuilder;
  portalView?: PortalView;
  /** first-person arms, drawn after the world in their own pass */
  viewModel: ViewModel | null = null;
  private warning = false;
  quality: Quality = 'high';
  private auto = true;
  /** dynamic resolution multiplier (0.5..1) controlled by the frame-rate governor */
  private dyn = 1;
  private slowT = 0; private fastT = 0;
  private lastT = performance.now();

  constructor(canvas: HTMLCanvasElement) {
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.gl.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.type = THREE.PCFSoftShadowMap;
    this.gl.toneMapping = THREE.ACESFilmicToneMapping;
    this.gl.toneMappingExposure = 1.05;
    this.camera.rotation.order = 'YXZ';
    this.scene.add(this.camera);

    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -45; sc.right = sc.top = 45; sc.near = 1; sc.far = 160;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.04;
    this.scene.add(this.sun, this.sun.target);

    window.addEventListener('resize', () => this.resize());
    this.resize();
  }

  private envTex?: THREE.Texture;
  private envRT?: THREE.WebGLRenderTarget;

  /** free geometries, materials and textures of an object tree (sky dome, stars, sun sprite) */
  private disposeTree(o: THREE.Object3D) {
    o.traverse((c) => {
      const m = c as THREE.Mesh;
      m.geometry?.dispose();
      const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
      for (const mt of mats) { (mt as THREE.SpriteMaterial).map?.dispose(); mt.dispose(); }
    });
  }

  private makeSky(map: MapDef): THREE.Mesh {
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(400, 32, 16),
      new THREE.ShaderMaterial({
        side: THREE.BackSide, depthWrite: false, fog: false,
        uniforms: { top: { value: new THREE.Color(map.skyTop) }, bottom: { value: new THREE.Color(map.skyBottom) } },
        vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
        fragmentShader: 'varying vec3 vP; uniform vec3 top; uniform vec3 bottom; void main(){ float t = smoothstep(-0.1, 0.8, vP.y); gl_FragColor = vec4(mix(bottom, top, t), 1.0); }',
      }),
    );
    sky.renderOrder = -1;
    const env = map.env ?? {};
    const dir = new THREE.Vector3(...(env.sunDir ?? [40, 70, 25])).normalize();
    if (env.stars) {
      const n = env.stars, pos = new Float32Array(n * 3);
      let a = 12345; const r = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
      for (let i = 0; i < n; i++) { const y = 0.05 + r() * 0.95, th = r() * Math.PI * 2, rr = Math.sqrt(1 - y * y); pos[i * 3] = Math.cos(th) * rr * 390; pos[i * 3 + 1] = y * 390; pos[i * 3 + 2] = Math.sin(th) * rr * 390; }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const pts = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false, fog: false, depthWrite: false, transparent: true, opacity: 0.85 }));
      sky.add(pts);
    }
    if (env.sunDisc) {
      const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d')!;
      const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
      gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.12, 'rgba(255,250,235,1)'); gr.addColorStop(0.2, 'rgba(255,230,190,0.55)'); gr.addColorStop(1, 'rgba(255,200,150,0)');
      g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), color: env.sunColor ?? 0xfff1dd, fog: false, depthWrite: false, blending: THREE.AdditiveBlending, transparent: true }));
      sp.position.copy(dir).multiplyScalar(380); sp.scale.set(90, 90, 1); sky.add(sp);
    }
    return sky;
  }

  loadMap(map: MapDef) {
    this.mapBuilder?.dispose();
    if (this.mapBuilder) this.scene.remove(this.mapBuilder.group);
    this.mapBuilder = new MapBuilder(map);
    this.scene.add(this.mapBuilder.group);
    if (this.portalView) { this.scene.remove(this.portalView.group); this.portalView.dispose(); this.portalView = undefined; }
    if (map.portals?.length) {
      this.portalView = new PortalView(this.gl, map.portals);
      this.scene.add(this.portalView.group);
      this.portalView.maxViews = QUALITY[this.quality].portals; this.portalView.resScale = QUALITY[this.quality].portalRes;
      this.setDimension(0, true);
    }

    const env = map.env ?? {};
    const fm = QUALITY[this.quality].fogMul;
    this.scene.fog = new THREE.Fog(map.fog, (env.fogNear ?? 60) * fm, (env.fogFar ?? 260) * fm);
    this.gl.toneMappingExposure = env.exposure ?? 1.05;
    this.sun.color.set(env.sunColor ?? 0xfff1dd);
    this.sun.intensity = env.sunIntensity ?? 2.6;
    const sd = env.sunDir ?? [40, 70, 25]; this.sunOffset.set(sd[0], sd[1], sd[2]);
    this.scene.children.filter((c) => c instanceof THREE.HemisphereLight).forEach((c) => this.scene.remove(c));
    this.scene.add(new THREE.HemisphereLight(map.skyBottom, map.skyTop, env.hemiIntensity ?? 1.1));

    if (this.sky) { this.scene.remove(this.sky); this.disposeTree(this.sky); }
    this.sky = this.makeSky(map);
    this.scene.add(this.sky);

    // image-based reflections from the sky so metal, glass and wet floors have something to reflect
    this.envRT?.dispose(); this.envTex?.dispose();
    const pm = new THREE.PMREMGenerator(this.gl);
    const es = new THREE.Scene(); es.add(this.makeSky(map));
    this.envRT = pm.fromScene(es, 0.02); this.envTex = this.envRT.texture; pm.dispose();
    this.disposeTree(es);
    this.scene.environment = this.envTex;
    this.scene.environmentIntensity = 0.55;
    this.viewModel?.setLighting(map.skyTop, map.skyBottom, env.sunColor ?? 0xfff1dd, env.sunIntensity ?? 2.6);
  }

  /** Keep the shadow frustum centred on the viewer. */
  followLight(x: number, y: number, z: number) {
    this.sun.target.position.set(x, 0, z);
    this.sun.position.set(x + this.sunOffset.x, y + this.sunOffset.y, z + this.sunOffset.z);
    this.sky?.position.set(x, y, z);
  }

  /** Apply a quality preset (render scale, shadows, portal views, draw distance). */
  setQuality(q: Quality) {
    this.quality = q;
    const d = QUALITY[q];
    const wasShadows = this.gl.shadowMap.enabled;
    this.gl.shadowMap.enabled = d.shadow > 0; this.sun.castShadow = d.shadow > 0;
    if (d.shadow > 0 && this.sun.shadow.mapSize.x !== d.shadow) { this.sun.shadow.mapSize.set(d.shadow, d.shadow); this.sun.shadow.map?.dispose(); this.sun.shadow.map = null; }
    if (wasShadows !== this.gl.shadowMap.enabled) this.scene.traverse((o) => { const m = (o as THREE.Mesh).material; if (m) (Array.isArray(m) ? m : [m]).forEach((x) => { x.needsUpdate = true; }); });
    this.camera.far = d.far; this.camera.updateProjectionMatrix();
    if (this.scene.fog instanceof THREE.Fog) { /* fog distances are set per map; the multiplier is applied in loadMap */ }
    if (this.portalView) { this.portalView.maxViews = d.portals; this.portalView.resScale = d.portalRes; }
    this.applyScale(); this.resize();
  }
  setAutoScale(on: boolean) { this.auto = on; if (!on) { this.dyn = 1; this.applyScale(); this.resize(); } }
  get renderScale() { return QUALITY[this.quality].scale * this.dyn; }
  private applyScale() { this.gl.setPixelRatio(Math.max(0.35, Math.min(window.devicePixelRatio, QUALITY[this.quality].dprCap) * this.renderScale)); }
  /**
   * Frame-rate governor: if the game stays under ~32 fps for 3 s the render resolution drops a step; if it stays above ~58 fps
   * for 6 s it climbs back. Only changes the resolution, never gameplay.
   */
  reportFps(fps: number, dt: number) {
    if (!this.auto || fps <= 0) return;
    if (fps < 32) { this.slowT += dt; this.fastT = 0; } else if (fps > 58) { this.fastT += dt; this.slowT = 0; } else { this.slowT = this.fastT = 0; }
    if (this.slowT > 3 && this.dyn > 0.5) { this.dyn = Math.max(0.5, this.dyn - 0.1); this.slowT = 0; this.applyScale(); this.resize(); }
    else if (this.fastT > 6 && this.dyn < 1) { this.dyn = Math.min(1, this.dyn + 0.05); this.fastT = 0; this.applyScale(); this.resize(); }
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.gl.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.viewModel?.resize(w / h);
  }

  /** Show the geometry/portals/zones of dimension `d`. `warn` makes the geometry that is about to appear pulse as a ghost. */
  setDimension(d: 0 | 1, instant = false) {
    this.mapBuilder?.setDimension(d, instant);
    const map = this.mapBuilder?.mapDef;
    this.portalView?.setActive((map?.portals ?? []).filter((p) => p.dim === undefined || p.dim === d).map((p) => p.id));
  }
  setShiftWarning(on: boolean) { this.warning = on; }

  /** 4D Shift vision strength target (0 = off). The effect eases in/out. */
  private phaseTarget = 0; private phaseK = 0; private phaseFx: PhaseFx | null = null;
  setPhase(on: boolean) { this.phaseTarget = on ? 1 : 0; }
  get phaseStrength() { return this.phaseK; }

  render() {
    const now = performance.now();
    const rawDt = (now - this.lastT) / 1000; const dt = Math.min(0.1, rawDt); this.lastT = now;
    this.mapBuilder?.update(dt, now / 1000, this.warning);
    this.portalView?.render(this.scene, this.camera, now / 1000);
    this.phaseK += (this.phaseTarget - this.phaseK) * (1 - Math.exp(-Math.min(0.5, rawDt) * 6));
    if (this.phaseTarget === 0 && this.phaseK < 0.01) this.phaseK = 0;
    if (this.phaseK > 0.005) {
      this.phaseFx ??= new PhaseFx();
      this.phaseFx.render(this.gl, this.scene, this.camera, Math.min(1, this.phaseK), now / 1000);
    } else this.gl.render(this.scene, this.camera);
    if (this.phaseK < 0.6) this.viewModel?.render(this.gl);
    this.portalView?.endFrame();
  }
}
