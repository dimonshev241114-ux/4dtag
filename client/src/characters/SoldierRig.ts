import * as THREE from 'three';
import { ARMOR_COLORS, DEFAULT_LOOK, SUIT_COLORS, VISOR_COLORS, type Look } from '@4dtag/shared';

/**
 * Procedural futuristic-soldier character.
 *
 * - A real THREE.Bone hierarchy (hips -> spine -> chest -> neck -> head, shoulder -> arm -> forearm -> hand,
 *   thigh -> shin -> foot) with rigid armour pieces bound to bones, placed at human proportions (1.8 m tall).
 * - PBR materials (MeshStandardMaterial): fabric with a generated bump map, metallic armour, emissive accents/visor.
 * - Animation is procedural: every joint chases a target angle with exponential smoothing, so transitions between
 *   idle / run / air / crouch / slide / wall-run / grapple never snap.
 *
 * Convention: faces -Z at yaw 0 (same as the camera). Origin is at the feet.
 * This is an interim, original model. It is NOT photoreal; a glTF import can replace it behind the same interface.
 */

export interface RigInput {
  /** horizontal speed (m/s) and velocity relative to the character's facing */
  speed: number; localFwd: number; localSide: number; vy: number;
  grounded: boolean; crouched: boolean; sliding: boolean;
  wallRun: boolean; wallSide: number; // +1 wall on the right
  hook: 0 | 1 | 2; pitch: number;
  /** crouch height: current capsule half-cylinder (0.55 standing, 0.25 crouched) */
  halfCyl: number;
}

const STAND_HALF = 0.55, CROUCH_HALF = 0.25;
let fabricBump: THREE.CanvasTexture | null = null;
function getFabricBump(): THREE.CanvasTexture {
  if (fabricBump) return fabricBump;
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const img = g.createImageData(128, 128);
  for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) {
    // ripstop weave: crossing fine lines + noise
    const weave = ((x % 4 < 2) !== (y % 4 < 2)) ? 150 : 110;
    const n = weave + (Math.random() - 0.5) * 30 + (x % 32 === 0 || y % 32 === 0 ? -40 : 0);
    const i = (y * 128 + x) * 4; img.data[i] = img.data[i + 1] = img.data[i + 2] = n; img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  fabricBump = new THREE.CanvasTexture(c);
  fabricBump.wrapS = fabricBump.wrapT = THREE.RepeatWrapping; fabricBump.repeat.set(2, 2);
  return fabricBump;
}

interface Joint { bone: THREE.Bone; x: number; y: number; z: number; tx: number; ty: number; tz: number }

export class SoldierRig {
  readonly root = new THREE.Group();
  readonly skeleton: THREE.Skeleton;
  /** world-space-capable object at the right hand (rope origin for the grapple) */
  readonly rightHand = new THREE.Object3D();
  private joints = new Map<string, Joint>();
  private geos: THREE.BufferGeometry[] = [];
  private mats: THREE.Material[] = [];
  private accent!: THREE.MeshStandardMaterial;
  private visor!: THREE.MeshStandardMaterial;
  private suitMat!: THREE.MeshStandardMaterial;
  private armorMat!: THREE.MeshStandardMaterial;
  private armorLightMat!: THREE.MeshStandardMaterial;
  private baseVisor = 0;
  private taggerSpikes: THREE.Object3D[] = [];
  private taggerGlow: THREE.Object3D[] = [];
  private phase = 0;
  private hipBase = 0.95;
  private breathe = 0;
  private hips!: THREE.Bone;
  private chestMesh!: THREE.Object3D;

  constructor(accentColor: number, readonly look: Look = DEFAULT_LOOK) {
    const bones: THREE.Bone[] = [];
    const bone = (name: string, parent: THREE.Object3D, x: number, y: number, z: number): THREE.Bone => {
      const b = new THREE.Bone(); b.name = name; b.position.set(x, y, z); parent.add(b); bones.push(b);
      this.joints.set(name, { bone: b, x: 0, y: 0, z: 0, tx: 0, ty: 0, tz: 0 });
      return b;
    };
    // ---- skeleton (standing pose, metres) ----
    const hips = (this.hips = bone('hips', this.root, 0, 0.95, 0));
    const spine = bone('spine', hips, 0, 0.1, 0);
    const chest = bone('chest', spine, 0, 0.2, 0);
    const neck = bone('neck', chest, 0, 0.24, 0);
    const head = bone('head', neck, 0, 0.07, 0);
    const shL = bone('shoulderL', chest, -0.21, 0.17, 0), shR = bone('shoulderR', chest, 0.21, 0.17, 0);
    const elL = bone('elbowL', shL, 0, -0.29, 0), elR = bone('elbowR', shR, 0, -0.29, 0);
    const wrL = bone('wristL', elL, 0, -0.27, 0), wrR = bone('wristR', elR, 0, -0.27, 0);
    const hpL = bone('hipL', hips, -0.095, -0.03, 0), hpR = bone('hipR', hips, 0.095, -0.03, 0);
    const knL = bone('kneeL', hpL, 0, -0.43, 0), knR = bone('kneeR', hpR, 0, -0.43, 0);
    const anL = bone('ankleL', knL, 0, -0.43, 0), anR = bone('ankleR', knR, 0, -0.43, 0);
    this.skeleton = new THREE.Skeleton(bones);

    // ---- materials ----
    const suit = this.suitMat = this.mat({ color: SUIT_COLORS[look.suit] ?? SUIT_COLORS[0], roughness: 0.88, metalness: 0.0, bumpMap: getFabricBump(), bumpScale: 0.9 });
    const armor = this.armorMat = this.mat({ color: ARMOR_COLORS[look.armor] ?? ARMOR_COLORS[0], roughness: 0.34, metalness: 0.75 });
    const armorLight = this.armorLightMat = this.mat({ color: new THREE.Color(ARMOR_COLORS[look.armor] ?? ARMOR_COLORS[0]).lerp(new THREE.Color(0xffffff), 0.28), roughness: 0.3, metalness: 0.8 });
    const glow = look.visor === 0 ? accentColor : (VISOR_COLORS[look.visor] as number);
    const rubber = this.mat({ color: 0x0d0f14, roughness: 0.95, metalness: 0.0 });
    this.accent = this.mat({ color: accentColor, emissive: accentColor, emissiveIntensity: 1.6, roughness: 0.4, metalness: 0.2 });
    this.visor = this.mat({ color: 0x06121c, emissive: glow, emissiveIntensity: 0.9, roughness: 0.08, metalness: 0.9 });
    this.baseVisor = glow;

    // ---- helpers ----
    const add = (geo: THREE.BufferGeometry, m: THREE.Material, parent: THREE.Object3D, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0): THREE.Mesh => {
      this.geos.push(geo);
      const me = new THREE.Mesh(geo, m); me.position.set(x, y, z); me.scale.set(sx, sy, sz); me.rotation.set(rx, ry, rz);
      me.castShadow = true; me.receiveShadow = true; parent.add(me); return me;
    };
    const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
    const cap = (r: number, l: number) => new THREE.CapsuleGeometry(r, l, 4, 10);

    // ---- pelvis & torso ----
    add(box(0.33, 0.17, 0.21), suit, hips, 0, 0.0, 0);
    add(box(0.35, 0.07, 0.23), armor, hips, 0, 0.07, 0);                     // belt plate
    add(box(0.07, 0.05, 0.02), this.accent, hips, 0, 0.07, -0.12);           // belt buckle glow
    add(cap(0.14, 0.1), suit, spine, 0, 0.1, 0, 1.15, 1, 0.85);              // abdomen
    this.chestMesh = add(box(0.42, 0.33, 0.25), armor, chest, 0, 0.1, 0);    // chest armour
    add(box(0.34, 0.24, 0.05), armorLight, chest, 0, 0.12, -0.14);           // front plate
    add(box(0.03, 0.22, 0.015), this.accent, chest, -0.07, 0.12, -0.17);     // chest light strips
    add(box(0.03, 0.22, 0.015), this.accent, chest, 0.07, 0.12, -0.17);
    add(box(0.36, 0.22, 0.04), armorLight, chest, 0, 0.1, 0.145);            // back plate
    add(box(0.2, 0.07, 0.2), suit, chest, 0, 0.3, 0.0);                      // collar
    // backpack with twin thrusters
    const pack = add(box(0.3, 0.36, 0.15), armor, chest, 0, 0.08, 0.26);
    add(box(0.26, 0.05, 0.12), armorLight, pack, 0, 0.18, 0);
    const packParts: THREE.Object3D[][] = [[], [], []];
    for (const sx of [-0.08, 0.08]) { packParts[0]!.push(add(new THREE.CylinderGeometry(0.035, 0.045, 0.1, 12), this.accent, pack, sx, -0.2, 0.02)); }
    for (const sx of [-0.075, 0.075]) { packParts[1]!.push(add(box(0.08, 0.26, 0.05), this.accent, pack, sx, 0.0, 0.1)); packParts[1]!.push(add(box(0.1, 0.28, 0.02), armorLight, pack, sx, 0.0, 0.08)); }
    packParts[2]!.push(add(new THREE.CylinderGeometry(0.01, 0.012, 0.5, 6), armorLight, pack, 0.09, 0.4, 0.04));
    packParts[2]!.push(add(new THREE.CylinderGeometry(0.1, 0.02, 0.04, 16), armorLight, pack, -0.07, 0.24, 0.04, 1, 1, 1, 0.5));
    packParts[2]!.push(add(box(0.04, 0.04, 0.04), this.accent, pack, 0.09, 0.66, 0.04));
    packParts.forEach((arr, i) => arr.forEach((o) => { o.visible = i === look.pack; }));

    // ---- head & helmet ----
    add(cap(0.06, 0.04), suit, neck, 0, 0.0, 0);
    const helmet = add(new THREE.SphereGeometry(0.135, 24, 18), armor, head, 0, 0.1, 0, 1, 1.06, 1.12);
    add(new THREE.SphereGeometry(0.124, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.5), armorLight, head, 0, 0.145, 0.0, 1, 0.8, 1.1); // crown plate
    // visor: wraparound band, emissive
    add(new THREE.CylinderGeometry(0.139, 0.139, 0.062, 24, 1, true, -Math.PI * 0.62, Math.PI * 1.24), this.visor, helmet, 0, 0.035, 0, 1, 1, 1.0, 0, Math.PI, 0);
    add(box(0.16, 0.08, 0.1), armor, head, 0, 0.0, -0.075);                  // jaw guard / breather
    add(box(0.05, 0.03, 0.02), this.accent, head, 0, -0.005, -0.13);
    add(new THREE.CylinderGeometry(0.008, 0.008, 0.16, 6), armorLight, head, 0.1, 0.21, 0.07, 1, 1, 1, 0.2, 0, -0.15); // antenna
    // helmet variants. 0 standard (above); the others add or hide parts
    const baseHead: THREE.Object3D[] = [helmet];
    const heavy: THREE.Object3D[] = [], scout: THREE.Object3D[] = [], ghost: THREE.Object3D[] = [];
    for (const sx of [-1, 1]) heavy.push(add(box(0.05, 0.14, 0.15), armorLight, head, sx * 0.135, 0.07, -0.02));        // cheek guards
    heavy.push(add(box(0.05, 0.05, 0.3), armorLight, head, 0, 0.245, 0));                                              // ridge
    heavy.push(add(box(0.2, 0.07, 0.08), armor, head, 0, -0.045, -0.1));                                               // chin bar
    scout.push(add(new THREE.CylinderGeometry(0.145, 0.145, 0.028, 22), suit, helmet, 0, 0.0, 0, 1, 1, 1, 0, 0, 0));   // head band
    for (const sx of [-1, 1]) scout.push(add(new THREE.CylinderGeometry(0.036, 0.036, 0.05, 14), this.visor, head, sx * 0.05, 0.1, -0.15, 1, 1, 1, Math.PI / 2)); // goggle lenses
    scout.push(add(box(0.21, 0.03, 0.03), armor, head, 0, 0.1, -0.14));
    ghost.push(add(new THREE.SphereGeometry(0.15, 20, 14), suit, head, 0, 0.1, 0.02, 1, 1.1, 1.18));                    // hood
    ghost.push(add(box(0.2, 0.09, 0.1), suit, head, 0, 0.0, -0.1));                                                    // mask
    ghost.push(add(box(0.12, 0.018, 0.03), this.accent, head, 0, 0.1, -0.16));                                         // single eye slit
    const shellHidden = [[], [], baseHead, baseHead] as THREE.Object3D[][];
    [heavy, scout, ghost].forEach((arr, i) => arr.forEach((o) => { o.visible = look.helmet === i + 1; }));
    for (const o of shellHidden[look.helmet] ?? []) if (look.helmet === 2) o.scale.multiplyScalar(0.96);
    if (look.helmet === 3) { helmet.visible = true; this.visor.emissiveIntensity = 0.2; }
    // tagger crest (hidden until setTagger)
    const crest = add(box(0.03, 0.07, 0.24), this.accent, head, 0, 0.255, -0.01);
    const halo = add(new THREE.TorusGeometry(0.17, 0.012, 8, 28), this.accent, head, 0, 0.3, 0, 1, 1, 1, Math.PI / 2);
    this.taggerGlow.push(crest, halo);
    // ---- arms ----
    for (const [sh, el, wr, sgn] of [[shL, elL, wrL, -1], [shR, elR, wrR, 1]] as const) {
      add(new THREE.SphereGeometry(0.105, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.6), armor, sh, sgn * 0.03, 0.04, 0, 1, 0.85, 1.05); // shoulder pad
      add(box(0.06, 0.012, 0.1), this.accent, sh, sgn * 0.075, 0.075, 0);
      add(cap(0.052, 0.2), suit, sh, 0, -0.145, 0);                            // upper arm
      add(cap(0.058, 0.07), armor, el, 0, 0.01, 0, 1, 1, 1);                  // elbow guard
      add(cap(0.046, 0.18), suit, el, 0, -0.14, 0);                            // forearm
      add(box(0.075, 0.15, 0.085), armor, el, 0, -0.14, -0.01);                // gauntlet
      add(box(0.02, 0.1, 0.01), this.accent, el, sgn * 0.04, -0.14, -0.055);
      add(box(0.085, 0.1, 0.045), rubber, wr, 0, -0.045, -0.005);              // glove
      add(box(0.07, 0.05, 0.05), armorLight, wr, 0, -0.045, -0.04);            // knuckle guard
    }
    // tagger-only hardware: shoulder spikes and a spine blade, hidden for runners
    for (const [sh, sgn] of [[shL, -1], [shR, 1]] as const) {
      this.taggerGlow.push(add(new THREE.ConeGeometry(0.035, 0.2, 8), this.accent, sh, sgn * 0.1, 0.12, 0, 1, 1, 1, 0, 0, -sgn * 0.7));
      this.taggerGlow.push(add(new THREE.ConeGeometry(0.025, 0.14, 8), this.accent, sh, sgn * 0.13, 0.06, 0.04, 1, 1, 1, 0.3, 0, -sgn * 1.1));
    }
    this.taggerGlow.push(add(box(0.03, 0.4, 0.1), this.accent, chest, 0, 0.15, 0.31));
    wrR.add(this.rightHand); this.rightHand.position.set(0, -0.08, -0.05);
    // ---- legs ----
    for (const [hp, kn, an, sgn] of [[hpL, knL, anL, -1], [hpR, knR, anR, 1]] as const) {
      add(cap(0.075, 0.28), suit, hp, 0, -0.215, 0);                           // thigh
      add(box(0.15, 0.22, 0.17), armor, hp, sgn * 0.008, -0.2, -0.015);       // thigh plate
      add(cap(0.065, 0.07), armorLight, kn, 0, 0.0, -0.045, 1, 1, 1.2);       // knee pad
      add(cap(0.062, 0.26), suit, kn, 0, -0.22, 0);                            // shin
      add(box(0.12, 0.28, 0.13), armor, kn, 0, -0.22, -0.03);                  // shin guard
      add(box(0.02, 0.2, 0.01), this.accent, kn, sgn * 0.05, -0.22, -0.1);
      add(box(0.115, 0.075, 0.27), rubber, an, 0, -0.04, -0.06);               // boot
      add(box(0.12, 0.05, 0.09), armor, an, 0, -0.03, -0.13);                  // toe cap
      add(box(0.125, 0.012, 0.28), armorLight, an, 0, -0.082, -0.06);          // sole
    }
    this.teamAccent = accentColor; this.baseAccent = accentColor;
    this.setTagger(false);
  }

  private mat(p: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial {
    const m = new THREE.MeshStandardMaterial(p); this.mats.push(m); return m;
  }

  setAccent(color: number) {
    this.accent.color.setHex(color); this.accent.emissive.setHex(color); this.visor.emissive.setHex(color);
  }

  /** 1 = solid, <1 = see-through ghost (invisibility shimmer). */
  setOpacity(a: number) {
    if (a === this.opacity) return;
    this.opacity = a;
    for (const m of this.mats) { m.transparent = a < 1; m.opacity = a; m.depthWrite = a >= 1; m.needsUpdate = true; }
  }
  private opacity = 1;
  private baseAccent = 0;
  /** Ice-blue accent while slowed by the Freeze Gun. */
  setFrost(on: boolean) {
    if (on === this.frosted) return;
    this.frosted = on;
    if (on) this.baseAccent = this.accent.color.getHex();
    this.setAccent(on ? 0x9fe8ff : this.baseAccent);
  }
  private frosted = false;

  isTagger = false;
  /**
   * The tagger is unmistakable at any distance: blood-red armour and undersuit, white-hot red glow, crest, halo, shoulder spikes and a
   * slightly larger frame. Runners keep their own colours and team accent.
   */
  setTagger(on: boolean) {
    for (const o of this.taggerGlow) o.visible = on;
    if (on === this.isTagger && this.taggerInit) return;
    this.taggerInit = true; this.isTagger = on;
    const L = this.look;
    if (on) {
      this.suitMat.color.setHex(0x1c0a0d); this.armorMat.color.setHex(0x4a0f18); this.armorLightMat.color.setHex(0x8a2230);
      this.baseAccent = 0xff2a2a; this.setAccent(0xff2a2a); this.visor.emissive.setHex(0xff3a1a); this.visor.emissiveIntensity = 2.2;
      this.root.scale.setScalar(1.07);
    } else {
      this.suitMat.color.setHex(SUIT_COLORS[L.suit] ?? SUIT_COLORS[0]); this.armorMat.color.setHex(ARMOR_COLORS[L.armor] ?? ARMOR_COLORS[0]);
      this.armorLightMat.color.setHex(ARMOR_COLORS[L.armor] ?? ARMOR_COLORS[0]).lerp(new THREE.Color(0xffffff), 0.28);
      this.baseAccent = this.teamAccent; this.setAccent(this.teamAccent); this.visor.emissive.setHex(this.baseVisor); this.visor.emissiveIntensity = L.helmet === 3 ? 0.2 : 0.9;
      this.root.scale.setScalar(1);
    }
  }
  private taggerInit = false;
  private teamAccent = 0xffffff;

  private target(name: string, x: number, y = 0, z = 0) { const j = this.joints.get(name)!; j.tx = x; j.ty = y; j.tz = z; }

  /** Advance animation. dt in seconds. */
  update(dt: number, s: RigInput) {
    const crouchK = THREE.MathUtils.clamp((STAND_HALF - s.halfCyl) / (STAND_HALF - CROUCH_HALF), 0, 1);
    const moving = THREE.MathUtils.clamp(s.speed / 6, 0, 1.4);
    const dir = s.localFwd < -0.3 ? 1 : s.localFwd > 0.3 ? -1 : 1; // running backwards reverses the cycle
    const freq = THREE.MathUtils.clamp(s.speed * (s.crouched ? 0.55 : 0.42), 0, 4.6) * Math.PI * 2;
    if (s.grounded && !s.sliding) this.phase += dt * freq * dir;
    const sw = Math.sin(this.phase), co = Math.cos(this.phase);
    this.breathe += dt * 1.6;
    const lean = THREE.MathUtils.clamp(s.speed / 11, 0, 1) * 0.3;
    let hipDrop = 0, rootPitch = 0, rootRoll = 0;

    // defaults: relaxed idle
    this.target('spine', lean * 0.5, 0, 0); this.target('chest', lean * 0.5, 0, 0); this.target('neck', -lean * 0.4 - s.pitch * 0.25, 0, 0); this.target('head', -s.pitch * 0.45, 0, 0);
    this.target('shoulderL', 0, 0, 0.12); this.target('shoulderR', 0, 0, -0.12);
    this.target('elbowL', -0.15, 0, 0); this.target('elbowR', -0.15, 0, 0);
    this.target('wristL', 0, 0, 0); this.target('wristR', 0, 0, 0);
    this.target('hipL', 0, 0, -0.03); this.target('hipR', 0, 0, 0.03);
    this.target('kneeL', 0.05, 0, 0); this.target('kneeR', 0.05, 0, 0);
    this.target('ankleL', 0, 0, 0); this.target('ankleR', 0, 0, 0);

    if (s.sliding) {
      rootPitch = -0.95; hipDrop = 0.42;
      this.target('spine', 0.15); this.target('chest', 0.1); this.target('neck', 0.5); this.target('head', 0.5 - s.pitch * 0.3);
      this.target('hipL', -1.35, 0, -0.1); this.target('hipR', -1.45, 0, 0.1); this.target('kneeL', 0.25); this.target('kneeR', 0.15);
      this.target('ankleL', 0.5); this.target('ankleR', 0.5);
      this.target('shoulderL', 0.9, 0, 0.5); this.target('shoulderR', 0.9, 0, -0.5); this.target('elbowL', -0.5); this.target('elbowR', -0.5);
    } else if (s.wallRun) {
      const side = s.wallSide >= 0 ? 1 : -1;
      rootRoll = -side * 0.35; rootPitch = 0.1;
      const k = 0.9;
      this.target('hipL', sw * k * 0.9 - 0.15, 0, -0.05); this.target('hipR', -sw * k * 0.9 - 0.15, 0, 0.05);
      this.target('kneeL', Math.max(0, -co) * 1.3 + 0.35); this.target('kneeR', Math.max(0, co) * 1.3 + 0.35);
      // arm on the wall side reaches out and touches it, the other pumps
      if (side > 0) { this.target('shoulderR', -0.2, 0, -1.25); this.target('elbowR', -0.25); this.target('shoulderL', -sw * 0.8, 0, 0.1); this.target('elbowL', -1.1); }
      else { this.target('shoulderL', -0.2, 0, 1.25); this.target('elbowL', -0.25); this.target('shoulderR', sw * 0.8, 0, -0.1); this.target('elbowR', -1.1); }
    } else if (!s.grounded) {
      const rising = s.vy > 0;
      this.target('hipL', rising ? -0.9 : -0.35, 0, -0.1); this.target('hipR', rising ? 0.25 : -0.1, 0, 0.1);
      this.target('kneeL', rising ? 1.5 : 0.7); this.target('kneeR', rising ? 0.5 : 0.35);
      this.target('ankleL', 0.2); this.target('ankleR', 0.2);
      this.target('shoulderL', rising ? -0.4 : -2.5, 0, rising ? 0.5 : 0.7); this.target('shoulderR', rising ? -0.4 : -2.5, 0, rising ? -0.5 : -0.7);
      this.target('elbowL', -0.5); this.target('elbowR', -0.5);
      rootPitch = rising ? 0.05 : 0.15;
    } else if (s.crouched || crouchK > 0.2) {
      hipDrop = 0.36 * crouchK;
      const walk = moving * 0.6;
      this.target('hipL', -1.15 + sw * walk * 0.5, 0, -0.08); this.target('hipR', -1.15 - sw * walk * 0.5, 0, 0.08);
      this.target('kneeL', 1.95 - Math.max(0, sw) * walk * 0.4); this.target('kneeR', 1.95 - Math.max(0, -sw) * walk * 0.4);
      this.target('ankleL', 0.35); this.target('ankleR', 0.35);
      this.target('spine', 0.5); this.target('chest', 0.2); this.target('neck', -0.45 - s.pitch * 0.2);
      this.target('shoulderL', -0.5 - sw * walk * 0.25, 0, 0.15); this.target('shoulderR', -0.5 + sw * walk * 0.25, 0, -0.15);
      this.target('elbowL', -1.1); this.target('elbowR', -1.1);
    } else if (moving > 0.05) {
      const A = 0.55 + moving * 0.55;
      this.target('hipL', sw * A, 0, -0.03); this.target('hipR', -sw * A, 0, 0.03);
      this.target('kneeL', Math.max(0, -co) * (0.9 + moving * 0.9) + 0.1); this.target('kneeR', Math.max(0, co) * (0.9 + moving * 0.9) + 0.1);
      this.target('ankleL', -Math.max(0, sw) * 0.3); this.target('ankleR', Math.max(0, sw) * 0.3);
      const arm = 0.5 + moving * 0.5;
      this.target('shoulderL', -sw * arm, 0, 0.1); this.target('shoulderR', sw * arm, 0, -0.1);
      this.target('elbowL', -0.9 - moving * 0.5); this.target('elbowR', -0.9 - moving * 0.5);
      this.target('spine', lean + 0.03 * Math.abs(co), sw * 0.08); this.target('chest', lean * 0.5, -sw * 0.1);
      hipDrop = 0.02 * Math.abs(co);
    } else {
      const b = Math.sin(this.breathe) * 0.02;
      this.target('spine', b); this.target('shoulderL', b * 0.5, 0, 0.13 + b); this.target('shoulderR', b * 0.5, 0, -0.13 - b);
    }

    // grapple: reaching arm tracks the aim pitch; the rope hand is the right wrist
    if (s.hook !== 0) {
      this.target('shoulderR', -Math.PI / 2 - s.pitch * 0.9, 0, -0.15); this.target('elbowR', s.hook === 2 ? -0.35 : -0.1);
    }

    // pelvis tilt (slide lean / wall-run roll) goes through the same smoothing as every other joint
    this.target('hips', rootPitch, 0, rootRoll);

    // ---- exponential smoothing: no popping between states ----
    const k = 1 - Math.exp(-dt * 16);
    for (const j of this.joints.values()) {
      j.x += (j.tx - j.x) * k; j.y += (j.ty - j.y) * k; j.z += (j.tz - j.z) * k;
      j.bone.rotation.set(j.x, j.y, j.z);
    }
    this.hips.position.y += (this.hipBase - hipDrop - this.hips.position.y) * (1 - Math.exp(-dt * 12));
    this.root.updateMatrixWorld(true);
  }

  dispose() {
    this.geos.forEach((g) => g.dispose());
    this.mats.forEach((m) => m.dispose());
    this.skeleton.dispose();
  }
}
