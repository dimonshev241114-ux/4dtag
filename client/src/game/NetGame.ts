import * as THREE from 'three';
import {
  DT, CLASSES, GADGET_ORDER, GADGETS, gadgetsFor, type ClassId, type GadgetId, MAX_CMDS_PER_MSG, freezeCmd, PhysicsWorld, PLAYER, VF, cmdToWire, decodeFull, decodeView, eyeOffset, getMap, newPlayerState, sanitizeCmd, stepPlayer, resolveDimensionOverlap, EV,
  type HookState, type InputCmd, type MapDef, type MatchPlayer, type PlayerBody, type PlayerState, type RemoteView, type RoundInfo, type ServerMsg, DEFAULT_LOOK, type Look,
} from '@4dtag/shared';
import { Renderer } from '../render/Renderer';
import { Minimap } from '../ui/Minimap';
import { Grenades } from '../render/Grenades';
import { audio } from '../audio/Audio';
import { ViewModel } from '../render/ViewModel';
import { Fx } from '../render/Fx';
import { HookView } from '../render/HookView';
import { Input } from '../input/Input';
import { Hud } from '../ui/Hud';
import { Connection } from '../net/Connection';
import { SoldierRig } from '../characters/SoldierRig';

/** How far behind the newest snapshot remote players are drawn. Two snapshot intervals (20 Hz) hides jitter. */
const INTERP_DELAY = 0.1;
const MAX_PENDING = 240;

interface Sample { t: number; v: RemoteView }
interface Remote {
  id: number; name: string; color: number;
  rig: SoldierRig; label: THREE.Sprite; hookView: HookView;
  buf: Sample[];
  yaw: number;
  lastEv: number;
  stepDist?: number; lx?: number; lz?: number;
  /** latest drawn pose (for the spectator camera) */
  pose?: { x: number; eyeY: number; z: number; yaw: number; pitch: number };
}

interface DecoyView { rig: SoldierRig; label: THREE.Sprite; x: number; y: number; z: number; tx: number; ty: number; tz: number; yaw: number; moving: boolean; seen: number }

export interface NetStats {
  rtt: number; snapsPerSec: number; pending: number; corrections: number; lastErr: number; maxErr: number; remotes: number; bufferMs: number;
}
export interface GameSettings { fov: number }

function makeLabel(name: string, color: number): THREE.Sprite {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const g = c.getContext('2d')!;
  g.font = '700 30px "Segoe UI", system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = 6; g.strokeStyle = 'rgba(5,3,20,0.85)'; g.strokeText(name, 128, 32);
  g.fillStyle = '#' + color.toString(16).padStart(6, '0'); g.fillText(name, 128, 32);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  sp.scale.set(1.3, 0.325, 1);
  return sp;
}

const angleLerp = (a: number, b: number, t: number) => { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return a + d * t; };

/**
 * A live networked match from the local player's point of view.
 *  - the local player is predicted: inputs are simulated immediately with the SAME shared sim the server runs
 *  - each snapshot carries the server's state + the last input it processed; we adopt it and replay the inputs the
 *    server has not seen yet (reconciliation), smoothing any visible correction
 *  - remote players are drawn ~100 ms in the past, interpolated from buffered snapshots
 */
export class NetGame {
  readonly map: MapDef;
  private phys: PhysicsWorld;
  private pb: PlayerBody;
  state: PlayerState;
  private prev = { x: 0, y: 0, z: 0 };
  private offset = { x: 0, y: 0, z: 0 }; // decaying visual correction
  private acc = 0;
  private last = performance.now();
  private raf = 0;
  private seq = 0;
  private pending: InputCmd[] = [];
  private outbox: InputCmd[] = [];
  private remotes = new Map<number, Remote>();
  private hookView = new HookView();
  private hud = new Hud();
  private disposed = false;
  // smoothed presentation
  private eye = 1.62; private roll = 0; private fov: number;
  private hand = new THREE.Vector3();
  // clock sync for remote interpolation
  private clockOffset = 0; private clockInit = false;
  // stats
  private statSnaps = 0; private statT = performance.now(); private snapRate = 0;
  private corrections = 0; private lastErr = 0; private maxErr = 0; private frames = 0; private fpsT = 0; fps = 0;
  // round state (server-authoritative; we only display it, except that we mirror the countdown freeze for prediction)
  round: RoundInfo | null = null;
  private clock = { phase: 0, left: 0, rescue: 0, at: performance.now() };
  private clockKnown = false;
  private dimension: 0 | 1 = 0;
  private shiftIn = { v: -1, at: 0 };
  /** distance of the last big jump (portal / blink); the next frame must not interpolate across it */
  private snapView = false;
  private fx = new Fx();
  private mini: Minimap;
  private nades = new Grenades();
  /** gadgets for the local player's class this round (key 1 = first) */
  private loadout: GadgetId[] | null = null;
  private myCls: ClassId | undefined;
  private gad: number[] = [];
  private decoys = new Map<number, DecoyView>();
  private info = new Map<number, { name: string; color: number; look: Look }>();
  private wasCaught = false;
  private wasEliminated = false;
  private specTarget: number | null = null;
  private specKeys = (e: KeyboardEvent) => { if (!this.spectating) return; if (e.code === 'ArrowRight' || e.code === 'KeyE' || e.code === 'Space') this.cycleSpectate(1); else if (e.code === 'ArrowLeft' || e.code === 'KeyQ') this.cycleSpectate(-1); };
  private specClick = () => { if (this.spectating) this.cycleSpectate(1); };
  private centreUntil = 0;
  /** event bits raised since last read (audio/VFX in Phase 8) */
  eventLog = 0;
  onStats?: (s: NetStats) => void;

  constructor(
    private renderer: Renderer, private conn: Connection, private input: Input,
    mapId: string, private selfId: number, players: MatchPlayer[], private settings: GameSettings,
  ) {
    const map = getMap(mapId);
    if (!map) throw new Error(`unknown map ${mapId}`);
    this.map = map;
    this.fov = settings.fov;
    renderer.loadMap(map);
    audio.startMusic(mapId);
    this.vm = new ViewModel(players.find((p) => p.id === selfId)?.color ?? 0x4cf2ff, players.find((p) => p.id === selfId)?.look);
    renderer.viewModel = this.vm; this.vm.resize(window.innerWidth / window.innerHeight);
    this.vm.setLighting(map.skyTop, map.skyBottom, map.env?.sunColor ?? 0xfff1dd, map.env?.sunIntensity ?? 2.6);
    this.phys = new PhysicsWorld(map);
    this.state = newPlayerState({ x: 0, y: 0, z: 0 });
    const me = players.find((p) => p.id === selfId);
    if (!me || !decodeFull(me.state, this.state)) throw new Error('match start did not include a valid local state');
    this.pb = this.phys.addPlayer(this.state.pos);
    this.pb.collider.setHalfHeight(this.state.halfCyl);
    this.pb.body.setTranslation(this.state.pos, true);
    this.phys.sync();
    this.prev = { ...this.state.pos };
    this.renderer.scene.add(this.hookView.group, this.fx.group, this.nades.group);
    this.myCls = players.find((p) => p.id === selfId)?.cls;
    if (this.myCls) this.loadout = [...CLASSES[this.myCls].loadout];
    this.mini = new Minimap(map);
    document.getElementById('hud')?.append(this.mini.canvas);
    for (const p of players) this.info.set(p.id, { name: p.name, color: p.color, look: p.look });
    for (const p of players) if (p.id !== selfId) this.addRemote(p);
    renderer.camera.fov = this.fov; renderer.camera.updateProjectionMatrix();
    this.hud.setRoster(players.map((p) => ({ id: p.id, name: p.name, color: p.color })), selfId);
    window.addEventListener('keydown', this.specKeys);
    renderer.gl.domElement.addEventListener('mousedown', this.specClick);
    this.raf = requestAnimationFrame(this.frame);
  }

  private addRemote(p: MatchPlayer) {
    const rig = new SoldierRig(p.color, p.look);
    const label = makeLabel(p.name, p.color);
    const hookView = new HookView();
    this.renderer.scene.add(rig.root, label, hookView.group);
    const s = newPlayerState({ x: 0, y: 0, z: 0 });
    const r: Remote = { id: p.id, name: p.name, color: p.color, rig, label, hookView, buf: [], yaw: 0, lastEv: 0 };
    if (decodeFull(p.state, s)) {
      r.yaw = s.yaw;
      r.buf.push({ t: -1e9, v: { id: p.id, x: s.pos.x, y: s.pos.y, z: s.pos.z, vx: 0, vy: 0, vz: 0, yaw: s.yaw, pitch: s.pitch, halfCyl: s.halfCyl, flags: VF.GROUNDED, ev: 0 } });
    }
    this.remotes.set(p.id, r);
    if (this.round) rig.setTagger(p.id === this.round.taggerId);
  }

  /** During the pre-round countdown movement is locked (look still works). Mirrors the server so prediction matches. */
  /** True once the server has eliminated the local player: no input, camera follows another runner. */
  get spectating(): boolean { return !!this.round?.players.find((p) => p.id === this.selfId)?.eliminated; }

  /** Runners the spectator may watch. Never the tagger (the server does not even send the tagger's position to spectators). */
  private spectateCandidates(): Remote[] {
    const r = this.round; if (!r) return [];
    return [...this.remotes.values()].filter((x) => x.id !== r.taggerId && !r.players.find((p) => p.id === x.id)?.eliminated && !!x.pose);
  }
  private cycleSpectate(dir: number) {
    const c = this.spectateCandidates(); if (c.length === 0) return;
    const i = c.findIndex((x) => x.id === this.specTarget);
    this.specTarget = c[(i + dir + c.length * 2) % c.length]!.id;
  }

  private get frozen(): boolean {
    return this.clockKnown ? this.clock.phase === 0 : (this.round ? this.round.phase === 'countdown' : true);
  }

  /** A round message arrived (roles, captures, results). */
  setRound(info: RoundInfo) {
    if (this.disposed) return;
    const prev = this.round;
    this.round = info;
    for (const r of this.remotes.values()) r.rig.setTagger(r.id === info.taggerId);
    this.vm.setTagger(info.taggerId === this.selfId);
    const me = info.players.find((p) => p.id === this.selfId);
    if (me?.eliminated && !this.wasEliminated) {
      audio.eliminated(); this.hud.flash('red'); this.hud.centre('ELIMINATED', 'Caught too many times — you are now spectating'); this.centreUntil = performance.now() + 4000;
      this.pending.length = 0; this.outbox.length = 0; this.input.override = null;
    }
    this.wasEliminated = !!me?.eliminated;
    if (me) {
      const caught = me.caught;
      if (caught && !this.wasCaught) { audio.caught(); this.hud.flash('red'); this.hud.centre('CAUGHT!', 'Wait for a runner to hit the green switch'); this.centreUntil = performance.now() + 3500; }
      if (!caught && this.wasCaught && info.phase === 'active') { audio.freed(); this.hud.flash('green'); this.hud.centre('FREED!', 'Run!'); this.centreUntil = performance.now() + 2500; }
      if (!prev || prev.phase !== 'active') {
        if (info.phase === 'countdown') this.centreUntil = 0;
      }
      this.wasCaught = caught;
    }
    if (me && prev && me.role === 'tagger' && me.captures > (prev.players.find((p) => p.id === this.selfId)?.captures ?? 0)) { audio.tagHit(); this.vm.trigger('hit'); }
    if (info.phase === 'over' && prev?.phase !== 'over') {
      const iAmTagger = me?.role === 'tagger';
      if (info.winner) { if ((info.winner === 'tagger') === iAmTagger) audio.win(); else audio.lose(); }
    }
    if (info.phase === 'over') this.hud.centre(null);
  }

  // ---------------- gadgets ----------------
  /** Decoys are server entities: [owner, x, y, z, yaw, moving]. They are drawn as a copy of their owner. */
  private syncDecoys(list: number[][]) {
    const now = performance.now();
    for (const d of list) {
      const [owner, x, y, z, yaw, moving] = d as [number, number, number, number, number, number];
      let v = this.decoys.get(owner);
      if (!v) {
        const inf = this.info.get(owner) ?? { name: '?', color: 0xffffff, look: DEFAULT_LOOK };
        const rig = new SoldierRig(inf.color, inf.look); const label = makeLabel(inf.name, inf.color);
        rig.setTagger(false);
        this.renderer.scene.add(rig.root, label);
        v = { rig, label, x, y, z, tx: x, ty: y, tz: z, yaw, moving: moving === 1, seen: now };
        this.decoys.set(owner, v);
      }
      v.tx = x; v.ty = y; v.tz = z; v.yaw = yaw; v.moving = moving === 1; v.seen = now;
    }
    for (const [owner, v] of this.decoys) if (v.seen !== now) { this.removeDecoy(owner, v); }
  }
  private removeDecoy(owner: number, v: DecoyView) {
    this.renderer.scene.remove(v.rig.root, v.label);
    v.rig.dispose(); (v.label.material as THREE.SpriteMaterial).map?.dispose(); v.label.material.dispose();
    this.decoys.delete(owner);
  }
  private updateDecoys(dt: number, cam: THREE.Camera) {
    const k = 1 - Math.exp(-dt * 18);
    for (const v of this.decoys.values()) {
      v.x += (v.tx - v.x) * k; v.y += (v.ty - v.y) * k; v.z += (v.tz - v.z) * k;
      const feetY = v.y - 0.92;
      v.rig.root.position.set(v.x, feetY, v.z); v.rig.root.rotation.y = v.yaw;
      const sp = v.moving ? 6 : 0;
      v.rig.update(dt, { speed: sp, localFwd: sp, localSide: 0, vy: 0, grounded: true, crouched: false, sliding: false, wallRun: false, wallSide: 1, hook: 0, pitch: 0, halfCyl: 0.55 });
      v.label.position.set(v.x, feetY + 2.15, v.z);
      const dist = cam.position.distanceTo(v.label.position);
      const sc = THREE.MathUtils.clamp(dist / 14, 0.8, 2.2); v.label.scale.set(1.3 * sc, 0.325 * sc, 1);
      v.label.visible = dist < 60;
    }
  }

  /** Try to use the gadget bound to a number key. The server decides; this only avoids obviously pointless requests. */
  private pollGadgetKeys() {
    const slot = this.input.takeGadget();
    if (slot === null || !this.round || this.round.phase !== 'active' || this.spectating) return;
    const me = this.round.players.find((p) => p.id === this.selfId);
    if (!me || me.caught) return;
    const g = (this.loadout ?? gadgetsFor(me.role))[slot]; if (!g) return;
    if (!GADGETS[g].roles.includes(me.role)) return;
    const i = GADGET_ORDER.indexOf(g) * 3;
    if (this.gad[i + 2] === 0) { audio.ammoEmpty(); return; }
    if ((this.gad[i] ?? 0) > 0) return;     // recharging
    this.conn.send({ t: 'use', g });
  }

  /** One-shot effects broadcast by the server. */
  onFx(m: Extract<ServerMsg, { t: 'fx' }>) {
    if (this.disposed) return;
    if (m.k === 'freeze') {
      // beams start at the shooter's eye; for our own shot start at the hand so it does not cover the view
      const own = m.by === this.selfId;
      const a = own ? [this.hand.x, this.hand.y, this.hand.z] : m.a;
      this.fx.beam(a, m.b, m.hit ? 0xbff4ff : 0x7fd8ff, m.hit ? 0.5 : 0.3);
      if (!own) audio.gadget('freeze', { x: m.a[0]!, y: m.a[1]!, z: m.a[2]! });
      if (m.hit) audio.freezeHit({ x: m.b[0]!, y: m.b[1]!, z: m.b[2]! });
      if (m.hit) {
        this.fx.burst(m.b, 0xbff4ff, 2.6, 0.6);
        if (this.round?.taggerId === this.selfId) { this.hud.flash('blue'); this.hud.centre('FROZEN!', 'You are slowed'); this.centreUntil = performance.now() + 1800; }
      }
    } else if (m.k === 'blink') {
      this.fx.burst(m.a, 0x9a7bff, 2.4, 0.5); this.fx.burst(m.b, 0x4cf2ff, 2.4, 0.5);
      if (m.by !== this.selfId) audio.gadget('blink', { x: m.a[0]!, y: m.a[1]!, z: m.a[2]! });
      if (m.by === this.selfId) this.hud.flash('blue');
    } else if (m.k === 'throw' && m.g) {
      this.nades.throw(m.g, m.by, m.a, m.b);
      audio.gadget(m.g, { x: m.a[0]!, y: m.a[1]!, z: m.a[2]! });
      if (m.by === this.selfId) this.vm.trigger('use');
    } else if (m.k === 'land' && m.g) {
      this.nades.land(m.g, m.by, m.a);
    } else if (m.k === 'burst' && m.g) {
      this.nades.burst(m.g, m.by, m.a, m.b[0] ?? 0, m.b[1] ?? 0);
      audio.grenadeBurst(m.g, { x: m.a[0]!, y: m.a[1]!, z: m.a[2]! });
      const v = m.v ?? [];
      let mineSecs = 0;
      for (let i = 0; i + 1 < v.length; i += 2) if (v[i] === this.selfId) mineSecs = v[i + 1]!;
      if (m.g === 'flash') {
        this.fx.burst(m.a, 0xffffff, 7, 0.35);
        if (mineSecs > 0) { this.hud.whiteout(mineSecs); audio.flashRing(mineSecs); this.hud.centre('FLASHED!', 'You are blinded and slowed'); this.centreUntil = performance.now() + Math.min(2500, mineSecs * 1000); }
      } else if (m.g === 'emp') {
        this.fx.burst(m.a, 0x4aa8ff, 8, 0.6);
        if (mineSecs > 0) { this.hud.flash('blue'); this.hud.centre('EMP!', 'Your gadgets are jammed'); this.centreUntil = performance.now() + 2200; }
      } else if (m.g === 'cryo') this.fx.burst(m.a, 0x9fe8ff, 5, 0.6);
    } else if (m.k === 'pop') {
      this.fx.burst(m.a, m.hit ? 0xffd166 : 0xffffff, 2.0, 0.45);
      audio.pop({ x: m.a[0]!, y: m.a[1]!, z: m.a[2]! });
    }
  }

  private updateRoundHud() {
    const r = this.round; if (!r) return;
    const now = performance.now();
    const elapsed = (now - this.clock.at) / 1000;
    const left = r.phase === 'over' ? 0 : Math.max(0, this.clock.left - (this.clockKnown ? elapsed : 0));
    this.hud.setRound(r, this.selfId, left, this.clock.rescue);
    audio.switchHum(r.phase === 'active' ? this.clock.rescue : 0);
    if (r.phase === 'countdown') { const n = Math.ceil(left); if (n !== this.lastBeep && n <= 3 && n >= 1) { this.lastBeep = n; audio.beep(); } }
    else if (this.lastBeep !== 0 && r.phase === 'active') { this.lastBeep = 0; audio.beep(true); }
    const meP = r.players.find((p) => p.id === this.selfId);
    this.hud.buildGadgets(!meP || meP.eliminated ? 'none' : meP.role, this.loadout ?? undefined);
    this.hud.setGadgets(this.gad);
    const ghost = (this.gad[1] ?? 0) > 0, boosted = this.state.speedMul > 1.01, slowed = this.state.speedMul < 0.99;
    this.hud.setEffects(ghost, slowed, boosted);
    if (!this.spectating) this.hud.spectate(null, false);
    if (r.phase === 'countdown') {
      const me = r.players.find((p) => p.id === this.selfId);
      const tg = me?.role === 'tagger';
      this.hud.centre(tg ? `YOU ARE THE TAGGER\n${Math.ceil(left)}` : `GET READY\n${Math.ceil(left)}`,
        tg ? 'Touch the runners to send them to prison' : 'Avoid the tagger · free prisoners at the green switch');
    } else if (r.phase === 'active' && now > this.centreUntil) this.hud.centre(null);
  }

  // ---------------- dimensions ----------------
  /** The server flipped the world: mirror it in the local physics and visuals, and move the predicted player out of any wall that just appeared. */
  private applyDimension(d: 0 | 1) {
    if (d === this.dimension) return;
    this.dimension = d;
    this.phys.setDimension(d);
    this.renderer.setDimension(d);
    if (!this.spectating) {
      if (resolveDimensionOverlap(this.state, this.pb, this.phys)) { this.prev = { ...this.state.pos }; this.offset.x = this.offset.y = this.offset.z = 0; }
      this.pb.body.setTranslation(this.state.pos, true); this.phys.sync();
    }
    audio.dimensionShift();
    this.hud.flash('blue');
    this.hud.centre('DIMENSION SHIFT', d === 1 ? 'Dimension 1 · new walls, new rifts' : 'Back to dimension 0'); this.centreUntil = performance.now() + 1800;
  }

  /** Seconds until the next dimension flip, counted down locally between snapshots (-1 if this map has none). */
  private shiftLeft(): number {
    if (!this.map.shift || this.shiftIn.v < 0) return -1;
    return Math.max(0, this.shiftIn.v - (performance.now() - this.shiftIn.at) / 1000);
  }

  // ---------------- network in ----------------
  onSnapshot(m: Extract<ServerMsg, { t: 'snap' }>) {
    if (this.disposed) return;
    this.statSnaps++;
    const ng = m.g ?? [];
    for (let i = 0; i < GADGET_ORDER.length; i++) if ((this.gad[i * 3] ?? 0) <= 0 && (ng[i * 3] ?? 0) > 0 && this.round?.phase === 'active') { audio.gadget(GADGET_ORDER[i]!); const gid = GADGET_ORDER[i]!; this.vm.trigger(gid === 'freeze' ? 'freeze' : gid === 'blink' ? 'blink' : 'use'); }
    this.gad = ng;
    this.syncDecoys(m.d ?? []);
    if (m.r) {
      this.clock = { phase: m.r[0]!, left: m.r[1]!, rescue: m.r[2]!, at: performance.now() }; this.clockKnown = true;
      this.shiftIn = { v: m.r[4] ?? -1, at: performance.now() };
      this.applyDimension((m.r[3] ?? 0) === 1 ? 1 : 0);
    }
    const now = performance.now() / 1000;
    const sample = m.k * DT - now;
    if (!this.clockInit) { this.clockOffset = sample; this.clockInit = true; } else this.clockOffset += (sample - this.clockOffset) * 0.05;

    for (const raw of m.o) {
      const v = decodeView(raw);
      const r = v && this.remotes.get(v.id);
      if (!v || !r) continue;
      r.buf.push({ t: m.k * DT, v });
      if (r.buf.length > 40) r.buf.shift();
    }
    this.reconcile(m);
  }

  private reconcile(m: Extract<ServerMsg, { t: 'snap' }>) {
    const sv = newPlayerState({ x: 0, y: 0, z: 0 });
    if (!decodeFull(m.me, sv)) return;
    while (this.pending.length && this.pending[0]!.seq <= m.a) this.pending.shift();

    const before = { ...this.state.pos };
    // adopt the authoritative state, then re-apply everything the server has not processed yet
    Object.assign(this.state.pos, sv.pos); Object.assign(this.state.vel, sv.vel);
    const keep = this.state;
    keep.yaw = sv.yaw; keep.pitch = sv.pitch; keep.grounded = sv.grounded; keep.halfCyl = sv.halfCyl; keep.crouched = sv.crouched;
    keep.slideTime = sv.slideTime; keep.slideCd = sv.slideCd; keep.airTicks = sv.airTicks; keep.airJumps = sv.airJumps; keep.prevButtons = sv.prevButtons;
    keep.wallRunning = sv.wallRunning; keep.wallNx = sv.wallNx; keep.wallNz = sv.wallNz; keep.wallSide = sv.wallSide; keep.wallTime = sv.wallTime; keep.wallCd = sv.wallCd;
    keep.yawBias = sv.yawBias; keep.hook = sv.hook; keep.hookCd = sv.hookCd; keep.speedMul = sv.speedMul; keep.landSpeed = sv.landSpeed;
    this.pb.collider.setHalfHeight(keep.halfCyl);
    this.pb.body.setTranslation(keep.pos, true);
    this.phys.sync();
    const fz = this.frozen;
    for (const c of this.pending) stepPlayer(keep, fz ? freezeCmd(c) : c, this.pb, this.phys);

    const dx = keep.pos.x - before.x, dy = keep.pos.y - before.y, dz = keep.pos.z - before.z;
    const err = Math.hypot(dx, dy, dz);
    this.lastErr = err;
    if (err > 0.003) {
      this.corrections++; this.maxErr = Math.max(this.maxErr, err);
      if (err > 3) { this.offset.x = this.offset.y = this.offset.z = 0; this.prev = { ...keep.pos }; } // too far to hide: snap
      else {
        // keep what is drawn continuous: shift the interpolation anchor with the correction and carry the difference as a decaying offset
        this.prev.x += dx; this.prev.y += dy; this.prev.z += dz;
        this.offset.x -= dx; this.offset.y -= dy; this.offset.z -= dz;
      }
    }
  }

  // ---------------- audio ----------------
  private vm: ViewModel;
  private lastYaw = 0; private lastPitch = 0;
  private stepDist = 0;
  private wallAudio = false;
  private localAudio(ev: number, prevVy: number, buttons: number) {
    if (this.frozenForAudio()) return;
    const s = this.state, pos = { x: s.pos.x, y: s.pos.y, z: s.pos.z };
    if (ev & EV.JUMP) audio.jump();
    if (ev & EV.AIR_JUMP) audio.airJump();
    if (ev & EV.WALL_JUMP) audio.airJump();
    if (ev & EV.LAND && prevVy < -3) audio.land(-prevVy);
    if (ev & EV.SLIDE_START) audio.slideStart();
    if (ev & EV.HOOK_FIRE) audio.hookFire();
    if (ev & EV.HOOK_ATTACH) audio.hookAttach();
    if (ev & EV.HOOK_MISS) audio.hookMiss();
    if (ev & EV.HOOK_RELEASE) audio.hookRelease();
    if (ev & EV.PORTAL) audio.portal();
    if (s.wallRunning !== this.wallAudio) { this.wallAudio = s.wallRunning; audio.wallrun(s.wallRunning); }
    const sp = Math.hypot(s.vel.x, s.vel.z);
    if (s.grounded && s.slideTime <= 0 && sp > 1.2) {
      this.stepDist += sp * DT;
      const sprint = sp > 7.5, stride = s.crouched ? 1.3 : sprint ? 2.4 : 1.8;
      if (this.stepDist > stride) { this.stepDist = 0; audio.footstep(undefined, sprint, s.crouched); }
    }
    void pos; void buttons;
  }
  private frozenForAudio() { return this.spectating || this.wasEliminated; }
  private lastBeep = -1;
  private audioTension() {
    const r = this.round; let t = 0;
    const me = r?.players.find((p) => p.id === this.selfId);
    if (r && r.phase === 'active' && me && me.role === 'runner' && !me.caught && !me.eliminated && !this.spectating) {
      const tg = this.remotes.get(r.taggerId);
      if (tg?.pose) {
        const d = Math.hypot(tg.pose.x - this.state.pos.x, tg.pose.z - this.state.pos.z);
        t = Math.max(0, 1 - d / 26); t = t * t * (3 - 2 * t);
      }
    }
    audio.setTension(t);
  }

  // ---------------- main loop ----------------
  private frame = (now: number) => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.frame);
    const dt = Math.min((now - this.last) / 1000, 0.25);
    this.last = now;
    this.acc += dt;
    let ticks = 0;
    if (this.spectating) this.acc = 0;
    while (this.acc >= DT && ticks < 8) {
      const raw = this.input.sample();
      const cmd = sanitizeCmd({ ...raw, seq: this.seq++ });
      if (cmd) {
        this.prev = { ...this.state.pos };
        const prevVy = this.state.vel.y;
        stepPlayer(this.state, this.frozen ? freezeCmd(cmd) : cmd, this.pb, this.phys);
        this.eventLog |= this.state.events;
        this.localAudio(this.state.events, prevVy, cmd.buttons);
        const jd = Math.hypot(this.state.pos.x - this.prev.x, this.state.pos.y - this.prev.y, this.state.pos.z - this.prev.z);
        if ((this.state.events & EV.PORTAL) || jd > 2.5) { // portal / blink: never smear the camera across the jump
          this.prev = { ...this.state.pos }; this.offset.x = this.offset.y = this.offset.z = 0;
          if (this.state.events & EV.PORTAL) { this.hud.flash('blue'); }
        }
        this.pending.push(cmd); if (this.pending.length > MAX_PENDING) this.pending.shift();
        this.outbox.push(cmd);
      }
      this.acc -= DT; ticks++;
    }
    if (ticks === 8) this.acc = 0;
    this.flushInputs();

    const a = this.acc / DT;
    const s = this.state;
    // exponential decay of visual correction
    const decay = Math.exp(-dt * 12);
    this.offset.x *= decay; this.offset.y *= decay; this.offset.z *= decay;
    const x = this.prev.x + (s.pos.x - this.prev.x) * a + this.offset.x;
    const y = this.prev.y + (s.pos.y - this.prev.y) * a + this.offset.y;
    const z = this.prev.z + (s.pos.z - this.prev.z) * a + this.offset.z;

    // presentation smoothing
    this.eye += (eyeOffset(s) - this.eye) * (1 - Math.exp(-dt * 16));
    const speed = Math.hypot(s.vel.x, s.vel.z);
    this.roll += ((s.wallRunning ? s.wallSide * 0.13 : 0) - this.roll) * (1 - Math.exp(-dt * 9));
    const fovTarget = this.settings.fov + Math.min(10, Math.max(0, speed - 6) * 1.3) + (s.hook.phase === 2 ? 4 : 0);
    this.fov += (fovTarget - this.fov) * (1 - Math.exp(-dt * 6));
    const cam = this.renderer.camera;
    if (this.spectating) {
      this.updateSpectatorCamera(cam);
    } else {
      cam.position.set(x, y + this.eye, z);
      cam.rotation.set(this.input.pitch, this.input.yaw + s.yawBias, this.roll);
    }
    this.hookView.group.visible = !this.spectating;
    if (Math.abs(cam.fov - this.fov) > 0.02) { cam.fov = this.fov; cam.updateProjectionMatrix(); }
    cam.updateMatrixWorld();
    this.hand.set(0.28, -0.22, -0.45).applyMatrix4(cam.matrixWorld);
    if (!this.spectating) this.hookView.update(s.hook, this.hand, cam, dt);

    audio.setListener(cam.position.x, cam.position.y, cam.position.z, cam.rotation.y);
    audio.wind(Math.hypot(s.vel.x, s.vel.y, s.vel.z));
    this.audioTension();
    audio.tick();
    const vmOn = !this.spectating && !this.wasEliminated;
    this.vm.visible = vmOn;
    if (vmOn) {
      this.vm.update({
        dt, speed, grounded: s.grounded, crouched: s.crouched, sliding: s.slideTime > 0, wallRun: s.wallRunning, wallSide: s.wallSide,
        hook: s.hook.phase as 0 | 1 | 2, vy: s.vel.y,
        dyaw: THREE.MathUtils.clamp(this.input.yaw - this.lastYaw, -0.3, 0.3), dpitch: THREE.MathUtils.clamp(this.input.pitch - this.lastPitch, -0.3, 0.3),
      });
    }
    this.lastYaw = this.input.yaw; this.lastPitch = this.input.pitch;
    this.pollGadgetKeys();
    this.renderer.setPhase(!this.spectating && (this.gad[GADGET_ORDER.indexOf('phase') * 3 + 1] ?? 0) > 0);
    this.updateRemotes(dt, cam);
    this.updateDecoys(dt, cam);
    this.drawMinimap(x, z);
    this.fx.update(dt, cam);
    this.nades.update(dt);
    this.renderer.followLight(x, y, z);
    this.renderer.render();

    this.frames++; this.fpsT += dt;
    if (this.fpsT >= 0.5) { this.fps = Math.round(this.frames / this.fpsT); this.renderer.reportFps(this.fps, this.fpsT); this.frames = 0; this.fpsT = 0; }
    const t = performance.now();
    if (t - this.statT >= 1000) { this.snapRate = this.statSnaps * 1000 / (t - this.statT); this.statSnaps = 0; this.statT = t; this.onStats?.(this.stats()); }
    this.hud.update(s, this.fps);
    const sl = this.shiftLeft();
    this.renderer.setShiftWarning(sl >= 0 && !!this.map.shift && sl <= this.map.shift.warn);
    this.hud.setWorld(this.map.shift ? this.dimension : null, sl, this.map.shift?.warn ?? 0, this.phys.gravityScaleAt(s.pos.x, s.pos.y, s.pos.z));
    this.updateRoundHud();
  };

  private updateSpectatorCamera(cam: THREE.PerspectiveCamera) {
    const c = this.spectateCandidates();
    let t = c.find((x) => x.id === this.specTarget);
    if (!t) { t = c[0]; this.specTarget = t?.id ?? null; }
    if (t?.pose) {
      cam.position.set(t.pose.x, t.pose.eyeY, t.pose.z);
      cam.rotation.set(t.pose.pitch, t.pose.yaw, 0);
      this.hud.spectate(t.name, c.length > 1);
    } else {
      // nobody left to watch: hover above the arena centre
      cam.position.set(0, 25, 0); cam.rotation.set(-1.2, 0, 0);
      this.hud.spectate('nobody', false);
    }
  }

  private flushInputs() {
    if (this.outbox.length === 0) return;
    if (!this.conn.isOpen) { this.outbox.length = 0; return; }
    for (let i = 0; i < this.outbox.length; i += MAX_CMDS_PER_MSG) {
      this.conn.send({ t: 'in', c: this.outbox.slice(i, i + MAX_CMDS_PER_MSG).map(cmdToWire) });
    }
    this.outbox.length = 0;
  }

  /** Minimap shows exactly what the server lets this client see: remotes with a fresh pose (invisible / hidden ones have none). */
  private drawMinimap(x: number, z: number) {
    let me = { x, z, yaw: this.state.yaw };
    if (this.spectating) { const t = this.specTarget === null ? undefined : this.remotes.get(this.specTarget); if (t?.pose) me = { x: t.pose.x, z: t.pose.z, yaw: t.pose.yaw }; }
    const tid = this.round?.taggerId;
    const dots: { x: number; z: number; color: string; tagger?: boolean }[] = [];
    for (const r of this.remotes.values()) {
      if (!r.pose) continue;
      dots.push({ x: r.pose.x, z: r.pose.z, color: '#' + r.color.toString(16).padStart(6, '0'), tagger: r.id === tid });
    }
    this.mini.draw(me, dots, performance.now());
  }

  private updateRemotes(dt: number, cam: THREE.Camera) {
    const T = performance.now() / 1000 + this.clockOffset - INTERP_DELAY;
    for (const r of this.remotes.values()) {
      const b = r.buf;
      const rp = this.round?.players.find((p) => p.id === r.id);
      // no fresh data for 0.6 s: the server stopped sending this player (invisible / hidden) -> do not leave a frozen ghost behind
      const stale = b.length > 0 && T - b[b.length - 1]!.t > 0.6;
      const hidden = b.length === 0 || stale || !!rp?.eliminated || (this.spectating && r.id === this.round?.taggerId);
      if (hidden) { r.rig.root.visible = false; r.label.visible = false; r.hookView.group.visible = false; r.pose = undefined; continue; }
      r.hookView.group.visible = true;
      r.rig.root.visible = true;
      let i = b.length - 1;
      while (i > 0 && b[i]!.t > T) i--;
      const A = b[i]!, B = b[Math.min(i + 1, b.length - 1)]!;
      let x: number, y: number, z: number, vx: number, vy: number, vz: number, yaw: number, pitch: number;
      if (B === A || T >= B.t) {
        // ahead of the newest data: extrapolate briefly on velocity, then hold
        const e = Math.min(Math.max(T - A.t, 0), 0.12), v = A.v;
        x = v.x + v.vx * e; y = v.y + v.vy * e; z = v.z + v.vz * e; vx = v.vx; vy = v.vy; vz = v.vz; yaw = v.yaw; pitch = v.pitch;
      } else {
        const k0 = THREE.MathUtils.clamp((T - A.t) / (B.t - A.t), 0, 1), a = A.v, bb = B.v;
        // a portal or blink between two snapshots is a jump, not a fast run: hold, then cut
        const k = Math.hypot(bb.x - a.x, bb.y - a.y, bb.z - a.z) > 3.5 ? (k0 < 1 ? 0 : 1) : k0;
        x = a.x + (bb.x - a.x) * k; y = a.y + (bb.y - a.y) * k; z = a.z + (bb.z - a.z) * k;
        vx = a.vx + (bb.vx - a.vx) * k; vy = a.vy + (bb.vy - a.vy) * k; vz = a.vz + (bb.vz - a.vz) * k;
        yaw = angleLerp(a.yaw, bb.yaw, k); pitch = a.pitch + (bb.pitch - a.pitch) * k;
      }
      while (b.length > 3 && b[1]!.t < T - 0.5) b.shift();
      const cur = (T >= B.t ? B : A).v;
      const f = cur.flags;
      const feetY = y - cur.halfCyl - PLAYER.radius - 0.02;
      r.rig.root.position.set(x, feetY, z);
      r.rig.root.rotation.y = yaw;
      r.pose = { x, eyeY: feetY + (f & VF.CROUCHED ? 1.1 : 1.62), z, yaw, pitch };
      if (this.spectating && r.id === this.specTarget) r.rig.root.visible = false; // first person: do not draw the body we are looking out of
      const sy = Math.sin(yaw), cy = Math.cos(yaw);
      r.rig.update(dt, {
        speed: Math.hypot(vx, vz), localFwd: vx * -sy + vz * -cy, localSide: vx * cy + vz * -sy, vy,
        grounded: (f & VF.GROUNDED) !== 0, crouched: (f & VF.CROUCHED) !== 0, sliding: (f & VF.SLIDING) !== 0,
        wallRun: (f & VF.WALLRUN) !== 0, wallSide: (f & VF.WALL_RIGHT) !== 0 ? 1 : -1,
        hook: (f & VF.HOOK_ATTACHED) !== 0 ? 2 : (f & VF.HOOK_FLY) !== 0 ? 1 : 0, pitch, halfCyl: cur.halfCyl,
      });
      r.label.position.set(x, feetY + 2.15 - (f & VF.CROUCHED ? 0.35 : 0), z);
      const dist = cam.position.distanceTo(r.label.position);
      r.label.visible = dist < 60 && !(this.spectating && r.id === this.specTarget) && (f & VF.INVIS) === 0;
      r.rig.setOpacity((f & VF.INVIS) !== 0 ? 0.22 : 1);
      if (r.lx !== undefined && (f & VF.GROUNDED) && !(f & VF.SLIDING)) {
        r.stepDist = (r.stepDist ?? 0) + Math.hypot(x - r.lx, z - r.lz!);
        const sprint = Math.hypot(vx, vz) > 7.5, stride = sprint ? 2.4 : 1.8;
        if (r.stepDist > stride) { r.stepDist = 0; if ((f & VF.INVIS) === 0 || dist < 3) audio.footstep({ x, y: feetY, z }, sprint, (f & VF.CROUCHED) !== 0, 'r' + r.id); }
      }
      r.lx = x; r.lz = z;
      r.rig.setFrost((f & VF.SLOWED) !== 0);
      const sc = THREE.MathUtils.clamp(dist / 14, 0.8, 2.2); r.label.scale.set(1.3 * sc, 0.325 * sc, 1);
      // rope for remote grapples
      const hk = cur.hook;
      if (hk && (f & (VF.HOOK_FLY | VF.HOOK_ATTACHED))) {
        const hs: HookState = { phase: (f & VF.HOOK_ATTACHED) ? 2 : 1, ox: hk.ox, oy: hk.oy, oz: hk.oz, dx: hk.dx, dy: hk.dy, dz: hk.dz, travelled: hk.travelled, total: hk.total, hit: hk.hit, rope: 0, time: 0 };
        r.rig.rightHand.getWorldPosition(this.hand);
        r.hookView.update(hs, this.hand, cam, dt);
      } else r.hookView.update({ phase: 0, ox: 0, oy: 0, oz: 0, dx: 0, dy: 0, dz: 1, travelled: 0, total: 0, hit: false, rope: 0, time: 0 }, this.hand, cam, dt);
      r.lastEv = cur.ev;
    }
  }

  stats(): NetStats {
    let bufMs = 0; for (const r of this.remotes.values()) { const n = r.buf.length; if (n > 1) bufMs = Math.max(bufMs, (r.buf[n - 1]!.t - r.buf[0]!.t) * 1000); }
    return { rtt: this.conn.rtt, snapsPerSec: this.snapRate, pending: this.pending.length, corrections: this.corrections, lastErr: this.lastErr, maxErr: this.maxErr, remotes: this.remotes.size, bufferMs: bufMs };
  }

  /** Test hook: current drawn position of a remote player's rig (world feet position). */
  remotePosition(id: number): { x: number; y: number; z: number } | null {
    const r = this.remotes.get(id); if (!r) return null;
    return { x: r.rig.root.position.x, y: r.rig.root.position.y, z: r.rig.root.position.z };
  }

  /** Test hook: is this remote drawn, and how many snapshots have we ever buffered/received for it. */
  remoteInfo(id: number): { visible: boolean; lastSampleT: number } | null {
    const r = this.remotes.get(id); if (!r) return null;
    return { visible: r.rig.root.visible, lastSampleT: r.buf.length ? r.buf[r.buf.length - 1]!.t : -1 };
  }
  decoyCount() { return this.decoys.size; }
  gadgetStatus() { return [...this.gad]; }
  cameraPosition() { const c = this.renderer.camera.position; return { x: c.x, y: c.y, z: c.z }; }

  /** Free everything this match created. Safe to call twice. */
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.renderer.setPhase(false);
    this.renderer.viewModel = null; this.vm.dispose(); this.mini.dispose();
    this.renderer.scene.remove(this.nades.group); this.nades.dispose();
    audio.stopMusic(); audio.stopLoop('wall'); audio.stopLoop('switch'); audio.setTension(0);
    cancelAnimationFrame(this.raf);
    window.removeEventListener('keydown', this.specKeys);
    this.renderer.gl.domElement.removeEventListener('mousedown', this.specClick);
    for (const r of this.remotes.values()) {
      this.renderer.scene.remove(r.rig.root, r.label, r.hookView.group);
      r.rig.dispose(); r.hookView.dispose();
      (r.label.material as THREE.SpriteMaterial).map?.dispose(); r.label.material.dispose();
    }
    this.remotes.clear();
    for (const [o, v] of [...this.decoys]) this.removeDecoy(o, v);
    this.renderer.scene.remove(this.hookView.group, this.fx.group);
    this.fx.dispose();
    this.hookView.dispose();
    this.phys.dispose();
  }
}
