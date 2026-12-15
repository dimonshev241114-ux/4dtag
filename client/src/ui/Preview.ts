import * as THREE from 'three';
import { type Look } from '@4dtag/shared';
import { SoldierRig } from '../characters/SoldierRig';

/** Small standalone 3D preview of the soldier for the customisation screen (own WebGL context, own scene, auto-rotating, draggable). */
export class Preview {
  readonly canvas = document.createElement('canvas');
  private gl: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private cam = new THREE.PerspectiveCamera(32, 0.78, 0.1, 30);
  private rig: SoldierRig | null = null;
  private raf = 0;
  private yaw = 0.5; private drag = false; private lastX = 0; private idle = 0;
  private color = 0x4cf2ff; private look: Look; private tagger = false;
  private t = performance.now();

  constructor(look: Look, color: number) {
    this.look = look; this.color = color;
    this.canvas.width = 300; this.canvas.height = 384; this.canvas.className = 'preview';
    this.gl = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true });
    this.gl.setPixelRatio(Math.min(window.devicePixelRatio, 2)); this.gl.setSize(300, 384, false);
    this.gl.toneMapping = THREE.ACESFilmicToneMapping; this.gl.shadowMap.enabled = true;
    this.scene.add(new THREE.HemisphereLight(0xdbe6ff, 0x5a4a6a, 2.4));
    const key = new THREE.DirectionalLight(0xfff0dd, 4.5); key.position.set(2, 3.5, 3); key.castShadow = true; this.scene.add(key);
    const rim = new THREE.DirectionalLight(0x5ad0ff, 3.2); rim.position.set(-3, 2, -2.5); this.scene.add(rim);
    const floor = new THREE.Mesh(new THREE.CircleGeometry(1.1, 48), new THREE.MeshStandardMaterial({ color: 0x151a24, roughness: 0.5, metalness: 0.6 }));
    floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; this.scene.add(floor);
    const ring = new THREE.Mesh(new THREE.RingGeometry(1.0, 1.06, 64), new THREE.MeshBasicMaterial({ color: this.color, side: THREE.DoubleSide }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.005; this.scene.add(ring);
    this.cam.position.set(0, 1.2, 3.35); this.cam.lookAt(0, 0.92, 0);
    this.canvas.addEventListener('pointerdown', (e) => { this.drag = true; this.lastX = e.clientX; this.canvas.setPointerCapture(e.pointerId); });
    this.canvas.addEventListener('pointerup', () => { this.drag = false; });
    this.canvas.addEventListener('pointermove', (e) => { if (this.drag) { this.yaw += (e.clientX - this.lastX) * 0.012; this.lastX = e.clientX; this.idle = 0; } });
    this.rebuild();
    const loop = () => {
      this.raf = requestAnimationFrame(loop);
      const now = performance.now(), dt = Math.min(0.05, (now - this.t) / 1000); this.t = now;
      this.idle += dt; if (!this.drag && this.idle > 1.5) this.yaw += dt * 0.5;
      if (this.rig) {
        this.rig.root.rotation.y = this.yaw;
        this.rig.update(dt, { speed: 0, localFwd: 0, localSide: 0, vy: 0, grounded: true, crouched: false, sliding: false, wallRun: false, wallSide: 1, hook: 0, pitch: 0, halfCyl: 0.55 });
      }
      this.gl.render(this.scene, this.cam);
    };
    loop();
  }

  private rebuild() {
    if (this.rig) { this.scene.remove(this.rig.root); this.rig.dispose(); }
    this.rig = new SoldierRig(this.color, this.look);
    this.rig.setTagger(this.tagger);
    this.rig.root.traverse((o) => { o.castShadow = true; });
    this.scene.add(this.rig.root);
  }
  setLook(look: Look) { this.look = look; this.rebuild(); }
  setTagger(on: boolean) { this.tagger = on; this.rig?.setTagger(on); }
  dispose() { cancelAnimationFrame(this.raf); this.rig?.dispose(); this.gl.dispose(); this.canvas.remove(); }
}
