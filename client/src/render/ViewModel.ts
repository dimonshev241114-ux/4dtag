import * as THREE from 'three';
import { ARMOR_COLORS, DEFAULT_LOOK, SUIT_COLORS, VISOR_COLORS, type Look } from '@4dtag/shared';

export interface VMInput {
  dt: number; speed: number; grounded: boolean; crouched: boolean; sliding: boolean;
  wallRun: boolean; wallSide: number; hook: 0 | 1 | 2; vy: number;
  /** mouse turn since last frame (radians): drives weapon-style sway */
  dyaw: number; dpitch: number;
}
type Cue = 'use' | 'blink' | 'freeze' | 'hit' | 'land';

/**
 * First-person arms and gloves, drawn in a second pass with their own camera (narrower FOV, cleared depth) so they never clip into
 * walls. They wear the player's own look (suit sleeves, gauntlets, gloves) and turn blood-red for the tagger. All motion is procedural:
 * idle breathing, run bob that scales with speed, sprint pumping, slide tuck, wall-run reach, grapple-launcher aim, gadget flicks.
 */
export class ViewModel {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(58, 1, 0.02, 6);
  visible = true;
  private arms: { root: THREE.Group; fore: THREE.Group; hand: THREE.Group; fingers: THREE.Mesh[]; sgn: number }[] = [];
  private mats: THREE.Material[] = [];
  private geos: THREE.BufferGeometry[] = [];
  private accent!: THREE.MeshStandardMaterial;
  private sleeve!: THREE.MeshStandardMaterial; private armor!: THREE.MeshStandardMaterial; private glove!: THREE.MeshStandardMaterial;
  private launcher = new THREE.Group();
  private gun = new THREE.Group();
  private phase = 0; private t = 0;
  private sx = 0; private sy = 0;      // sway
  private lift = 0; private dip = 0;    // landing dip / air lift
  private cueT = 0; private cue: Cue | null = null;
  private poseK = { sprint: 0, slide: 0, air: 0, crouch: 0, wall: 0, hook: 0 };
  private look: Look; private team: number; private tagger = false;
  private light = new THREE.DirectionalLight(0xffffff, 3.4);
  private hemi = new THREE.HemisphereLight(0xdbe6ff, 0x6a5a7a, 3.2);

  constructor(team: number, look: Look = DEFAULT_LOOK) {
    this.team = team; this.look = look;
    this.camera.rotation.order = 'YXZ';
    this.scene.add(this.hemi, this.light); this.light.position.set(0.6, 1, 0.8);
    this.build();
  }

  private mat(p: THREE.MeshStandardMaterialParameters) { const m = new THREE.MeshStandardMaterial(p); this.mats.push(m); return m; }
  private geo<T extends THREE.BufferGeometry>(g: T): T { this.geos.push(g); return g; }

  private build() {
    const L = this.look;
    this.sleeve = this.mat({ color: SUIT_COLORS[L.suit] ?? SUIT_COLORS[0], roughness: 0.88 });
    this.armor = this.mat({ color: ARMOR_COLORS[L.armor] ?? ARMOR_COLORS[0], roughness: 0.4, metalness: 0.55 });
    this.glove = this.mat({ color: 0x0d0f14, roughness: 0.92 });
    const glow = L.visor === 0 ? this.team : (VISOR_COLORS[L.visor] as number);
    this.accent = this.mat({ color: glow, emissive: glow, emissiveIntensity: 1.6, roughness: 0.4 });
    const armorLight = this.mat({ color: new THREE.Color(ARMOR_COLORS[L.armor] ?? ARMOR_COLORS[0]).lerp(new THREE.Color(0xffffff), 0.28), roughness: 0.3, metalness: 0.8 });
    for (const sgn of [-1, 1]) {
      const root = new THREE.Group(), fore = new THREE.Group(), hand = new THREE.Group();
      const m = (g: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0, p?: THREE.Object3D) => { const me = new THREE.Mesh(g, mat); me.position.set(x, y, z); (p ?? fore).add(me); return me; };
      // forearm points along -z (away from the camera); built in its local space with the elbow at the origin
      const arm = m(this.geo(new THREE.CapsuleGeometry(0.045, 0.34, 4, 10)), this.sleeve, 0, 0, -0.17); arm.rotation.x = Math.PI / 2;
      const gaunt = m(this.geo(new THREE.BoxGeometry(0.085, 0.075, 0.2)), this.armor, 0, 0.004, -0.3);
      m(this.geo(new THREE.BoxGeometry(0.095, 0.012, 0.15)), armorLight, 0, 0.044, -0.3);
      m(this.geo(new THREE.BoxGeometry(0.014, 0.02, 0.16)), this.accent, sgn * 0.045, 0.01, -0.3);
      m(this.geo(new THREE.BoxGeometry(0.02, 0.02, 0.12)), this.accent, 0, 0.052, -0.3);
      void gaunt;
      hand.position.set(0, 0, -0.42); fore.add(hand);
      m(this.geo(new THREE.BoxGeometry(0.088, 0.04, 0.095)), this.glove, 0, -0.002, -0.05, hand);           // palm
      m(this.geo(new THREE.BoxGeometry(0.09, 0.02, 0.05)), armorLight, 0, 0.03, -0.045, hand);              // knuckle plate
      const fingers: THREE.Mesh[] = [];
      for (let i = 0; i < 4; i++) {
        const f = m(this.geo(new THREE.CapsuleGeometry(0.0095, 0.06, 3, 6)), this.glove, -0.033 + i * 0.022, 0.004, -0.115, hand);
        f.rotation.x = Math.PI / 2 - 0.35; fingers.push(f);
      }
      const th = m(this.geo(new THREE.CapsuleGeometry(0.011, 0.045, 3, 6)), this.glove, sgn * -0.055, -0.01, -0.03, hand); th.rotation.set(0.3, 0, sgn * 1.0); fingers.push(th);
      root.add(fore); root.scale.setScalar(0.86); this.scene.add(root);
      this.arms.push({ root, fore, hand, fingers, sgn });
    }
    // grapple launcher on the right gauntlet
    const body = new THREE.Mesh(this.geo(new THREE.BoxGeometry(0.05, 0.05, 0.16)), this.armor); body.position.set(0, 0.07, 0);
    const barrel = new THREE.Mesh(this.geo(new THREE.CylinderGeometry(0.014, 0.018, 0.12, 10)), this.accent); barrel.rotation.x = Math.PI / 2; barrel.position.set(0, 0.07, -0.13);
    this.launcher.add(body, barrel); this.launcher.position.set(0, 0, -0.28); this.arms[1]!.fore.add(this.launcher);
    // freeze gun, shown briefly when fired
    const gb = new THREE.Mesh(this.geo(new THREE.BoxGeometry(0.07, 0.1, 0.26)), this.armor); gb.position.set(0, -0.02, -0.12);
    const gc = new THREE.Mesh(this.geo(new THREE.CylinderGeometry(0.02, 0.03, 0.18, 12)), this.mat({ color: 0x9fe8ff, emissive: 0x9fe8ff, emissiveIntensity: 1.8 })); gc.rotation.x = Math.PI / 2; gc.position.set(0, 0.0, -0.3);
    this.gun.add(gb, gc); this.gun.visible = false; this.arms[1]!.hand.add(this.gun);
    this.setTagger(this.tagger, true);
  }

  setTagger(on: boolean, force = false) {
    if (on === this.tagger && !force) return;
    this.tagger = on;
    const L = this.look;
    if (on) { this.sleeve.color.setHex(0x34121a); this.armor.color.setHex(0x8a1a2a); this.accent.color.setHex(0xff2a2a); this.accent.emissive.setHex(0xff2a2a); this.accent.emissiveIntensity = 2.4; }
    else {
      const glow = L.visor === 0 ? this.team : (VISOR_COLORS[L.visor] as number);
      this.sleeve.color.setHex(SUIT_COLORS[L.suit] ?? SUIT_COLORS[0]); this.armor.color.setHex(ARMOR_COLORS[L.armor] ?? ARMOR_COLORS[0]);
      this.accent.color.setHex(glow); this.accent.emissive.setHex(glow); this.accent.emissiveIntensity = 1.6;
    }
  }
  setLighting(sky: number, ground: number, sun: number, sunIntensity: number) {
    this.hemi.color.setHex(sky); this.hemi.groundColor.setHex(ground); this.light.color.setHex(sun); this.light.intensity = Math.max(2.4, Math.min(4, sunIntensity * 1.1));
  }
  trigger(c: Cue) { this.cue = c; this.cueT = 0; if (c === 'freeze') this.gun.visible = true; }
  resize(aspect: number) { this.camera.aspect = aspect; this.camera.updateProjectionMatrix(); }

  update(s: VMInput) {
    const dt = Math.min(s.dt, 0.05); this.t += dt;
    const k = (rate: number) => 1 - Math.exp(-dt * rate);
    const sprint = s.speed > 7.5 && s.grounded && !s.sliding;
    const tgt = { sprint: sprint ? 1 : 0, slide: s.sliding ? 1 : 0, air: !s.grounded && !s.wallRun ? 1 : 0, crouch: s.crouched && !s.sliding ? 1 : 0, wall: s.wallRun ? 1 : 0, hook: s.hook === 2 ? 1 : s.hook === 1 ? 0.7 : 0 };
    for (const key of Object.keys(tgt) as (keyof typeof tgt)[]) this.poseK[key] += (tgt[key] - this.poseK[key]) * k(9);
    const P = this.poseK;
    const moving = s.grounded && !s.sliding ? Math.min(1, s.speed / 6) : 0;
    this.phase += dt * (s.speed * 1.55) * (s.grounded && !s.sliding ? 1 : 0);
    const bobY = Math.abs(Math.sin(this.phase)) * 0.016 * moving * (1 + P.sprint * 0.8) - Math.sin(this.t * 1.5) * 0.002;
    const bobX = Math.cos(this.phase) * 0.012 * moving;
    // sway: the arms lag behind mouse movement and spring back
    this.sx += (-s.dyaw * 0.9 - this.sx) * k(14) * 0.6; this.sy += (s.dpitch * 0.9 - this.sy) * k(14) * 0.6;
    const sx = THREE.MathUtils.clamp(this.sx, -0.05, 0.05), sy = THREE.MathUtils.clamp(this.sy, -0.04, 0.04);
    // landing dip, air lift
    if (s.grounded) this.dip += (0 - this.dip) * k(10); else this.dip += ((s.vy < -6 ? 0.03 : 0) - this.dip) * k(6);
    this.lift += ((s.vy > 1 ? 0.02 : 0) - this.lift) * k(6);
    // cue animation (0..1 over 0.35 s)
    let cue = 0;
    if (this.cue) { this.cueT += dt; cue = Math.sin(Math.min(1, this.cueT / 0.4) * Math.PI); if (this.cueT > 0.5) { this.cue = null; this.gun.visible = false; } }
    const cueName = this.cue;

    this.arms.forEach((a, idx) => {
      const sgn = a.sgn, right = idx === 1;
      const alt = Math.sin(this.phase + (right ? Math.PI : 0)) * moving;    // alternating arm pump
      // base rest position (camera space, metres) and orientation
      let px = sgn * (0.2 + P.slide * 0.03), py = -0.3 + bobY - this.dip + this.lift - P.crouch * 0.03 - P.slide * 0.07, pz = -0.1 - P.air * 0.02;
      let rx = 0.32 + P.sprint * 0.2 - P.air * 0.1 - P.slide * 0.25, ry = sgn * 0.14 + sgn * P.slide * 0.25, rz = sgn * -0.12;
      px += bobX * sgn + sx * 0.6; py += sy * 0.6;
      pz += alt * 0.025 * (1 + P.sprint * 0.6); rx += alt * 0.1 * (1 + P.sprint * 0.6);
      // wall-run: the hand on the wall side reaches out, the other tucks
      if (P.wall > 0.01) { const onWall = sgn === (s.wallSide > 0 ? 1 : -1); px += sgn * (onWall ? 0.12 : -0.02) * P.wall; rz += sgn * (onWall ? 0.5 : 0) * P.wall; rx += (onWall ? 0.15 : 0) * P.wall; py += (onWall ? 0.03 : -0.02) * P.wall; }
      // grapple: right arm up and forward, aiming
      if (right && P.hook > 0.01) { px += -0.06 * P.hook; py += 0.12 * P.hook; pz += -0.12 * P.hook; rx += 0.35 * P.hook; ry += 0.08 * P.hook; }
      else if (!right && P.hook > 0.01) { py += 0.03 * P.hook; rx += 0.1 * P.hook; }
      // cues
      if (cueName === 'use') { if (right) { py += 0.07 * cue; pz += -0.1 * cue; rx += 0.5 * cue; } }
      if (cueName === 'blink') { py += 0.08 * cue; pz += -0.16 * cue; rx += 0.6 * cue; px += -sgn * 0.08 * cue; }
      if (cueName === 'freeze' && right) { px += -0.05 * cue; py += 0.11 * cue; pz += -0.16 * cue; rx += 0.75 * cue - 0.1 * Math.sin(this.cueT * 40) * (1 - cue); }
      if (cueName === 'hit' && right) { pz += -0.25 * cue; rx += 0.2 * cue; }
      a.root.position.set(px, py, pz); a.root.rotation.set(rx, ry, rz);
      a.fore.rotation.set(0, 0, 0);
      // fingers: relaxed curl, tighter when sprinting or aiming the freeze gun
      const curl = 0.35 + P.sprint * 0.35 + (cueName === 'freeze' && right ? 0.4 : 0) + (cueName === 'hit' ? 0.2 : 0);
      a.fingers.forEach((f, i) => { if (i < 4) f.rotation.x = Math.PI / 2 - curl - i * 0.03; });
    });
    this.launcher.visible = this.arms.length > 1;
    this.launcher.rotation.x = 0;
  }

  render(gl: THREE.WebGLRenderer) {
    if (!this.visible) return;
    const prevAuto = gl.autoClear, prevShadow = gl.shadowMap.autoUpdate;
    gl.autoClear = false; gl.shadowMap.autoUpdate = false;
    gl.clearDepth(); gl.render(this.scene, this.camera);
    gl.autoClear = prevAuto; gl.shadowMap.autoUpdate = prevShadow;
  }

  dispose() { this.geos.forEach((g) => g.dispose()); this.mats.forEach((m) => m.dispose()); }
}
