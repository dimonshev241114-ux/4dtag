import * as THREE from 'three';
import { DT, TRAINING_MAP, PhysicsWorld, newPlayerState, stepPlayer, teleportPlayer, initRapier, eyeOffset, type PlayerState, type PlayerBody } from '@4dtag/shared';
import { Renderer } from '../render/Renderer';
import { HookView } from '../render/HookView';
import { Input } from '../input/Input';
import { Hud } from '../ui/Hud';

const BASE_FOV = 85;

/** Phase-1/2 single-client sandbox: fixed-timestep simulation with render interpolation. Replaced by networked prediction in Phase 3. */
export class LocalGame {
  readonly renderer: Renderer;
  readonly input: Input;
  private hud = new Hud();
  private hookView = new HookView();
  private phys!: PhysicsWorld;
  private pb!: PlayerBody;
  state!: PlayerState;
  private prev = { x: 0, y: 0, z: 0 };
  private acc = 0;
  private last = performance.now();
  private frames = 0; private fpsT = 0; fps = 0;
  // smoothed presentation state
  private eye = 1.62; private roll = 0; private fov = BASE_FOV;
  private hand = new THREE.Vector3();
  /** every event bit raised since the last read (audio/VFX hook for Phase 8) */
  eventLog = 0;

  constructor(canvas: HTMLCanvasElement, onLockChange: (l: boolean) => void) {
    this.renderer = new Renderer(canvas);
    this.input = new Input(canvas, onLockChange);
  }

  async start() {
    await initRapier();
    const map = TRAINING_MAP;
    this.renderer.loadMap(map);
    this.renderer.scene.add(this.hookView.group);
    this.phys = new PhysicsWorld(map);
    this.state = newPlayerState(map.spawns[0]!);
    this.pb = this.phys.addPlayer(this.state.pos);
    this.prev = { ...this.state.pos };
    requestAnimationFrame(this.frame);
  }

  /** Debug/test helper: place the player (feet position) and reset transient movement state. */
  teleport(x: number, y: number, z: number, vx = 0, vy = 0, vz = 0) {
    teleportPlayer(this.state, this.pb, this.phys, { x, y, z });
    this.state.vel.x = vx; this.state.vel.y = vy; this.state.vel.z = vz;
    this.prev = { ...this.state.pos };
  }

  private frame = (now: number) => {
    requestAnimationFrame(this.frame);
    const dt = Math.min((now - this.last) / 1000, 0.25);
    this.last = now;
    this.acc += dt;
    let ticks = 0;
    while (this.acc >= DT && ticks < 8) {
      this.prev = { ...this.state.pos };
      stepPlayer(this.state, this.input.sample(), this.pb, this.phys);
      this.eventLog |= this.state.events;
      this.acc -= DT; ticks++;
    }
    if (ticks === 8) this.acc = 0;
    const a = this.acc / DT;
    const s = this.state;
    const x = this.prev.x + (s.pos.x - this.prev.x) * a;
    const y = this.prev.y + (s.pos.y - this.prev.y) * a;
    const z = this.prev.z + (s.pos.z - this.prev.z) * a;

    // presentation smoothing: stance height, wall-run lean, speed FOV
    const k = 1 - Math.exp(-dt * 16);
    this.eye += (eyeOffset(s) - this.eye) * k;
    const speed = Math.hypot(s.vel.x, s.vel.z);
    const rollTarget = s.wallRunning ? s.wallSide * 0.13 : 0;
    this.roll += (rollTarget - this.roll) * (1 - Math.exp(-dt * 9));
    const fovTarget = BASE_FOV + Math.min(10, Math.max(0, speed - 6) * 1.3) + (s.hook.phase === 2 ? 4 : 0);
    this.fov += (fovTarget - this.fov) * (1 - Math.exp(-dt * 6));

    const cam = this.renderer.camera;
    cam.position.set(x, y + this.eye, z);
    cam.rotation.set(this.input.pitch, this.input.yaw, this.roll); // look applies immediately for low latency
    if (Math.abs(cam.fov - this.fov) > 0.02) { cam.fov = this.fov; cam.updateProjectionMatrix(); }
    cam.updateMatrixWorld();

    // rope leaves from just right/below/in front of the camera
    this.hand.set(0.28, -0.22, -0.45).applyMatrix4(cam.matrixWorld);
    this.hookView.update(s.hook, this.hand, cam, dt);

    this.renderer.followLight(x, y, z);
    this.renderer.render();

    this.frames++; this.fpsT += dt;
    if (this.fpsT >= 0.5) { this.fps = Math.round(this.frames / this.fpsT); this.frames = 0; this.fpsT = 0; }
    this.hud.update(s, this.fps);
  };
}
