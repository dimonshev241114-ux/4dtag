/**
 * All game audio is synthesised with the Web Audio API at runtime (no asset files): footsteps, movement, grapple, gadgets, round
 * stings, a tension heartbeat and a procedural music bed per map. Positional sounds use a PannerNode relative to the listener
 * (the local camera).
 */
export type StepKind = 'concrete' | 'metal' | 'grass' | 'stone';
type Ctx = AudioContext;

interface MusicStyle { root: number; scale: number[]; bpm: number; wave: OscillatorType; pad: OscillatorType; bass: number[]; arp: boolean; hat: boolean; metal: boolean; gain: number }
const MINOR = [0, 3, 5, 7, 10], LYDIAN = [0, 2, 4, 6, 7, 9, 11], PHRYG = [0, 1, 5, 7, 8], WHOLE = [0, 2, 4, 6, 8, 10], DORIAN = [0, 2, 3, 5, 7, 9, 10];
const MUSIC: Record<string, MusicStyle> = {
  training: { root: 110, scale: DORIAN, bpm: 92, wave: 'triangle', pad: 'sine', bass: [0, 0, 5, 3], arp: true, hat: false, metal: false, gain: 0.7 },
  menu: { root: 73.4, scale: DORIAN, bpm: 78, wave: 'triangle', pad: 'sine', bass: [0, 3, 5, 3], arp: true, hat: false, metal: false, gain: 0.55 },
  neoncity: { root: 55, scale: MINOR, bpm: 112, wave: 'sawtooth', pad: 'sawtooth', bass: [0, 0, 3, 5], arp: true, hat: true, metal: false, gain: 0.8 },
  skyislands: { root: 98, scale: LYDIAN, bpm: 84, wave: 'sine', pad: 'triangle', bass: [0, 4, 7, 4], arp: true, hat: false, metal: false, gain: 0.75 },
  factory: { root: 49, scale: PHRYG, bpm: 100, wave: 'square', pad: 'sawtooth', bass: [0, 0, 1, 0], arp: false, hat: true, metal: true, gain: 0.8 },
  dimlab: { root: 82.4, scale: WHOLE, bpm: 76, wave: 'sine', pad: 'sine', bass: [0, 6, 0, 8], arp: true, hat: false, metal: false, gain: 0.7 },
};
const STEP_BY_MAP: Record<string, StepKind> = { training: 'concrete', neoncity: 'concrete', skyislands: 'stone', factory: 'metal', dimlab: 'concrete' };

export class AudioEngine {
  private ctx: Ctx | null = null;
  private master!: GainNode; private sfx!: GainNode; private music!: GainNode; private comp!: DynamicsCompressorNode;
  private noise!: AudioBuffer;
  private vol = { master: 0.8, sfx: 1, music: 0.5 };
  private lx = 0; private ly = 0; private lz = 0; private lyaw = 0;
  private stepKind: StepKind = 'concrete';
  private loops = new Map<string, { stop: () => void }>();
  private musicTimer: number | null = null; private musicStyle: MusicStyle | null = null; private nextBeat = 0; private beat = 0;
  private tension = 0; private hbTimer = 0; private hbAt = 0;
  private lastStep = new Map<string, number>();

  /** Must be called from a user gesture (click / key). Safe to call repeatedly. */
  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      const ctx = this.ctx = new AC({ latencyHint: 'interactive' });
      this.comp = ctx.createDynamicsCompressor(); this.comp.threshold.value = -14; this.comp.ratio.value = 5;
      this.master = ctx.createGain(); this.sfx = ctx.createGain(); this.music = ctx.createGain();
      this.sfx.connect(this.master); this.music.connect(this.master); this.master.connect(this.comp); this.comp.connect(ctx.destination);
      this.noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const d = this.noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      this.applyVolumes();
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }
  get ready(): boolean { return !!this.ctx && this.ctx.state === 'running'; }

  setVolumes(master: number, sfx: number, music: number) { this.vol = { master, sfx, music }; this.applyVolumes(); }
  private applyVolumes() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.vol.master, t, 0.05); this.sfx.gain.setTargetAtTime(this.vol.sfx, t, 0.05); this.music.gain.setTargetAtTime(this.vol.music * 0.5, t, 0.05);
  }

  setListener(x: number, y: number, z: number, yaw: number) {
    this.lx = x; this.ly = y; this.lz = z; this.lyaw = yaw;
    const c = this.ctx; if (!c) return;
    const L = c.listener;
    if (L.positionX) {
      L.positionX.value = x; L.positionY.value = y; L.positionZ.value = z;
      L.forwardX.value = -Math.sin(yaw); L.forwardY.value = 0; L.forwardZ.value = -Math.cos(yaw); L.upX.value = 0; L.upY.value = 1; L.upZ.value = 0;
    }
  }

  // ------------------------------------------------------------------ primitives
  /** number of sounds started (tests and diagnostics) */
  played = 0;
  private out(pos?: { x: number; y: number; z: number }, extraGain = 1): AudioNode {
    const c = this.ctx!; this.played++;
    if (!pos) { const g = c.createGain(); g.gain.value = extraGain; g.connect(this.sfx); return g; }
    const p = c.createPanner(); p.panningModel = 'equalpower'; p.distanceModel = 'inverse'; p.refDistance = 3; p.maxDistance = 70; p.rolloffFactor = 1.5;
    p.positionX.value = pos.x; p.positionY.value = pos.y; p.positionZ.value = pos.z;
    const g = c.createGain(); g.gain.value = extraGain; g.connect(p); p.connect(this.sfx);
    return g;
  }
  private tone(dest: AudioNode, f0: number, f1: number, dur: number, type: OscillatorType, vol: number, delay = 0, attack = 0.005) {
    const c = this.ctx!, t = c.currentTime + delay;
    const o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t); if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(dest); o.start(t); o.stop(t + dur + 0.05);
  }
  private burst(dest: AudioNode, dur: number, kind: BiquadFilterType, f0: number, f1: number, q: number, vol: number, delay = 0, attack = 0.004) {
    const c = this.ctx!, t = c.currentTime + delay;
    const s = c.createBufferSource(); s.buffer = this.noise; s.loop = true;
    const f = c.createBiquadFilter(); f.type = kind; f.Q.value = q; f.frequency.setValueAtTime(f0, t); if (f1 !== f0) f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(dest); s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.05);
  }
  /** continuous sound; returns a stop function (fades out) */
  private loop(key: string, make: (dest: AudioNode) => (() => void)[]) {
    if (!this.ctx || this.loops.has(key)) return;
    const c = this.ctx, g = c.createGain(); g.gain.value = 0.0001; g.gain.setTargetAtTime(1, c.currentTime, 0.05); g.connect(this.sfx);
    const stops = make(g);
    this.loops.set(key, { stop: () => { g.gain.setTargetAtTime(0.0001, c.currentTime, 0.08); setTimeout(() => { stops.forEach((s) => s()); g.disconnect(); }, 400); } });
  }
  stopLoop(key: string) { const l = this.loops.get(key); if (l) { l.stop(); this.loops.delete(key); } }
  stopAllLoops() { for (const k of [...this.loops.keys()]) this.stopLoop(k); }
  private noiseLoop(dest: AudioNode, kind: BiquadFilterType, freq: number, q: number, vol: number, lfo = 0) {
    const c = this.ctx!, s = c.createBufferSource(); s.buffer = this.noise; s.loop = true;
    const f = c.createBiquadFilter(); f.type = kind; f.frequency.value = freq; f.Q.value = q;
    const g = c.createGain(); g.gain.value = vol; s.connect(f); f.connect(g); g.connect(dest); s.start();
    let l: OscillatorNode | null = null;
    if (lfo) { l = c.createOscillator(); const lg = c.createGain(); l.frequency.value = lfo; lg.gain.value = vol * 0.6; l.connect(lg); lg.connect(g.gain); l.start(); }
    return () => { s.stop(); l?.stop(); };
  }

  // ------------------------------------------------------------------ movement
  setMap(mapId: string) { this.stepKind = STEP_BY_MAP[mapId] ?? 'concrete'; }
  /** `pos` omitted = the local player (non-positional). `sprint` louder, `crouch` quiet. */
  footstep(pos?: { x: number; y: number; z: number }, sprint = false, crouch = false, who = 'me') {
    if (!this.ready) return;
    const now = this.ctx!.currentTime; if (now - (this.lastStep.get(who) ?? 0) < 0.12) return; this.lastStep.set(who, now);
    const v = (crouch ? 0.25 : sprint ? 0.8 : 0.5) * (pos ? 1.0 : 0.7);
    const d = this.out(pos, 1), r = 0.85 + Math.random() * 0.3;
    switch (this.stepKind) {
      case 'metal': this.burst(d, 0.09, 'bandpass', 1900 * r, 1100 * r, 2.5, v * 0.55); this.tone(d, 160 * r, 90, 0.1, 'triangle', v * 0.5); this.tone(d, 1250 * r, 900, 0.14, 'sine', v * 0.12); break;
      case 'grass': this.burst(d, 0.11, 'lowpass', 1400 * r, 500, 0.7, v * 0.5); break;
      case 'stone': this.burst(d, 0.07, 'bandpass', 1500 * r, 800, 1.6, v * 0.5); this.tone(d, 120 * r, 70, 0.08, 'sine', v * 0.5); break;
      default: this.burst(d, 0.08, 'bandpass', 900 * r, 450, 1.1, v * 0.7); this.tone(d, 95 * r, 55, 0.09, 'sine', v * 0.55);
    }
  }
  jump(pos?: { x: number; y: number; z: number }) { if (!this.ready) return; const d = this.out(pos); this.burst(d, 0.12, 'bandpass', 500, 1400, 1, 0.25); this.tone(d, 140, 220, 0.1, 'sine', 0.18); }
  airJump(pos?: { x: number; y: number; z: number }) { if (!this.ready) return; const d = this.out(pos); this.burst(d, 0.22, 'bandpass', 600, 3000, 1.4, 0.35); this.tone(d, 300, 700, 0.18, 'triangle', 0.1); }
  land(strength: number, pos?: { x: number; y: number; z: number }) {
    if (!this.ready) return; const d = this.out(pos), k = Math.min(1, strength / 14);
    this.burst(d, 0.14, 'lowpass', 1200, 300, 0.8, 0.25 + k * 0.5); this.tone(d, 90, 40, 0.2, 'sine', 0.3 + k * 0.5);
  }
  slideStart() {
    if (!this.ready) return;
    this.loop('slide', (dest) => [this.noiseLoop(dest, 'bandpass', 1100, 0.9, 0.22, 7)]);
    setTimeout(() => this.stopLoop('slide'), 900);
  }
  wallrun(on: boolean) { if (!this.ready) return; if (on) this.loop('wall', (dest) => [this.noiseLoop(dest, 'bandpass', 700, 1.5, 0.2, 9)]); else this.stopLoop('wall'); }
  wind(speed: number) {
    if (!this.ready) return;
    if (speed > 12 && !this.loops.has('wind')) this.loop('wind', (dest) => [this.noiseLoop(dest, 'lowpass', 600, 0.5, 0.12, 0.4)]);
    else if (speed < 9 && this.loops.has('wind')) this.stopLoop('wind');
  }
  portal(pos?: { x: number; y: number; z: number }) { if (!this.ready) return; const d = this.out(pos); this.tone(d, 90, 500, 0.35, 'sine', 0.35); this.tone(d, 300, 60, 0.4, 'sawtooth', 0.08, 0.04); this.burst(d, 0.35, 'bandpass', 400, 2500, 2, 0.25); }

  // ------------------------------------------------------------------ grapple
  hookFire(pos?: { x: number; y: number; z: number }) { if (!this.ready) return; const d = this.out(pos); this.burst(d, 0.12, 'highpass', 3000, 6000, 0.7, 0.3); this.tone(d, 900, 240, 0.12, 'square', 0.1); }
  hookAttach(pos?: { x: number; y: number; z: number }) { if (!this.ready) return; const d = this.out(pos); this.tone(d, 220, 110, 0.09, 'square', 0.25); this.burst(d, 0.08, 'bandpass', 2200, 2200, 3, 0.3); this.tone(d, 55, 40, 0.18, 'sine', 0.4); }
  hookMiss() { if (!this.ready) return; const d = this.out(); this.tone(d, 500, 200, 0.12, 'triangle', 0.12); }
  hookRelease(pos?: { x: number; y: number; z: number }) { if (!this.ready) return; const d = this.out(pos); this.burst(d, 0.1, 'bandpass', 1800, 900, 2, 0.18); }

  // ------------------------------------------------------------------ gadgets
  gadget(id: string, pos?: { x: number; y: number; z: number }) {
    if (!this.ready) return; const d = this.out(pos);
    switch (id) {
      case 'invis': this.tone(d, 1200, 200, 0.6, 'sine', 0.2); this.burst(d, 0.6, 'bandpass', 4000, 500, 3, 0.12); break;
      case 'boost': this.tone(d, 200, 900, 0.35, 'sawtooth', 0.12); this.tone(d, 400, 1400, 0.35, 'square', 0.05); this.burst(d, 0.4, 'highpass', 1000, 5000, 0.7, 0.2); break;
      case 'decoy': this.tone(d, 660, 660, 0.12, 'sine', 0.2); this.tone(d, 880, 880, 0.12, 'sine', 0.2, 0.1); this.tone(d, 1320, 1320, 0.2, 'sine', 0.15, 0.2); break;
      case 'blink': this.tone(d, 1800, 120, 0.22, 'sine', 0.35); this.burst(d, 0.18, 'highpass', 3000, 8000, 0.7, 0.3); break;
      case 'phase': this.tone(d, 900, 60, 0.9, 'sine', 0.3); this.tone(d, 120, 480, 0.9, 'sawtooth', 0.1); this.burst(d, 0.9, 'bandpass', 3000, 300, 2, 0.25); for (let i = 0; i < 4; i++) this.tone(d, 1200 + i * 300, 400, 0.5, 'triangle', 0.06, i * 0.08); break;
      case 'flash': case 'smoke': case 'emp': case 'cryo': this.tone(d, 300, 520, 0.12, 'triangle', 0.18); this.burst(d, 0.12, 'bandpass', 1200, 2400, 2, 0.15); break;
      case 'freeze': this.tone(d, 2400, 600, 0.25, 'sawtooth', 0.12); this.burst(d, 0.25, 'bandpass', 5000, 2500, 4, 0.25); this.tone(d, 150, 60, 0.2, 'sine', 0.3); break;
    }
  }
  grenadeBurst(g: string, pos?: { x: number; y: number; z: number }) {
    if (!this.ready) return; const d = this.out(pos, 1.3);
    switch (g) {
      case 'flash': this.burst(d, 0.35, 'highpass', 800, 6000, 0.7, 0.9); this.tone(d, 2800, 2800, 0.5, 'sine', 0.2); this.tone(d, 80, 30, 0.3, 'sine', 0.8); break;
      case 'smoke': this.burst(d, 1.6, 'bandpass', 1800, 700, 0.8, 0.4); this.tone(d, 70, 50, 0.4, 'sine', 0.35); break;
      case 'emp': this.tone(d, 1500, 90, 0.6, 'sawtooth', 0.3); this.burst(d, 0.5, 'bandpass', 3000, 400, 2, 0.4); this.tone(d, 60, 30, 0.5, 'sine', 0.6); break;
      case 'cryo': for (let i = 0; i < 6; i++) this.tone(d, 3000 + i * 400, 1500, 0.4, 'sine', 0.09, i * 0.03); this.burst(d, 0.7, 'highpass', 3500, 9000, 1, 0.3); this.tone(d, 90, 40, 0.3, 'sine', 0.5); break;
    }
  }
  /** the ringing in your ears after a flashbang (fades out over `secs`) */
  flashRing(secs: number) {
    if (!this.ready) return; const c = this.ctx!, d = this.out(), now = c.currentTime;
    const o = c.createOscillator(), g = c.createGain(); o.type = 'sine'; o.frequency.value = 5200;
    g.gain.setValueAtTime(0.0001, now); g.gain.linearRampToValueAtTime(0.16, now + 0.05); g.gain.setValueAtTime(0.16, now + secs * 0.4); g.gain.exponentialRampToValueAtTime(0.0001, now + secs);
    o.connect(g); g.connect(d); o.start(now); o.stop(now + secs + 0.05);
  }
  freezeHit(pos?: { x: number; y: number; z: number }) { if (!this.ready) return; const d = this.out(pos); this.burst(d, 0.5, 'highpass', 3500, 9000, 1, 0.3); for (let i = 0; i < 5; i++) this.tone(d, 2400 + i * 380, 1800 + i * 200, 0.3, 'sine', 0.07, i * 0.04); }
  pop(pos?: { x: number; y: number; z: number }) { if (!this.ready) return; const d = this.out(pos); this.tone(d, 900, 100, 0.2, 'triangle', 0.3); this.burst(d, 0.15, 'highpass', 2000, 6000, 1, 0.25); }
  ammoEmpty() { if (!this.ready) return; const d = this.out(); this.tone(d, 150, 140, 0.06, 'square', 0.12); }

  // ------------------------------------------------------------------ round
  uiClick() { if (!this.ready) return; const d = this.out(); this.tone(d, 1100, 900, 0.05, 'square', 0.08); }
  uiHover() { if (!this.ready) return; const d = this.out(); this.tone(d, 1800, 1800, 0.03, 'sine', 0.03); }
  beep(go = false) { if (!this.ready) return; const d = this.out(); this.tone(d, go ? 1320 : 660, go ? 1320 : 660, go ? 0.5 : 0.18, 'square', go ? 0.18 : 0.14); if (go) this.tone(d, 880, 880, 0.5, 'sawtooth', 0.08); }
  caught() { if (!this.ready) return; const d = this.out(); this.tone(d, 440, 110, 0.5, 'sawtooth', 0.22); this.tone(d, 330, 70, 0.6, 'square', 0.1, 0.08); this.burst(d, 0.4, 'lowpass', 900, 150, 1, 0.3); }
  tagHit(pos?: { x: number; y: number; z: number }) { if (!this.ready) return; const d = this.out(pos); this.tone(d, 120, 45, 0.25, 'sine', 0.5); this.burst(d, 0.12, 'bandpass', 1500, 500, 1.2, 0.35); }
  freed() { if (!this.ready) return; const d = this.out(); [523, 659, 784, 1046].forEach((f, i) => this.tone(d, f, f, 0.3, 'triangle', 0.18, i * 0.07)); }
  switchHum(progress: number) {
    if (!this.ready) return;
    if (progress > 0 && !this.loops.has('switch')) this.loop('switch', (dest) => { const c = this.ctx!, o = c.createOscillator(), g = c.createGain(); o.type = 'sawtooth'; o.frequency.value = 110; g.gain.value = 0.05; o.connect(g); g.connect(dest); o.start(); this.switchOsc = o; return [() => { o.stop(); this.switchOsc = null; }]; });
    if (progress > 0 && this.switchOsc) this.switchOsc.frequency.setTargetAtTime(110 + progress * 330, this.ctx!.currentTime, 0.05);
    if (progress <= 0) this.stopLoop('switch');
  }
  private switchOsc: OscillatorNode | null = null;
  eliminated() { if (!this.ready) return; const d = this.out(); this.tone(d, 300, 40, 1.2, 'sawtooth', 0.25); this.burst(d, 1.0, 'lowpass', 1500, 80, 1, 0.3); }
  win() { if (!this.ready) return; const d = this.out(); [392, 494, 587, 784, 988].forEach((f, i) => { this.tone(d, f, f, 0.5, 'triangle', 0.2, i * 0.11); this.tone(d, f / 2, f / 2, 0.5, 'sine', 0.12, i * 0.11); }); }
  lose() { if (!this.ready) return; const d = this.out(); [392, 349, 311, 262].forEach((f, i) => this.tone(d, f, f * 0.98, 0.6, 'sawtooth', 0.14, i * 0.2)); }
  dimensionShift() { if (!this.ready) return; const d = this.out(); this.tone(d, 70, 700, 0.9, 'sawtooth', 0.2); this.tone(d, 700, 70, 0.9, 'sine', 0.2, 0.5); this.burst(d, 1.2, 'bandpass', 300, 3500, 1.5, 0.3); }
  shiftWarn() { if (!this.ready) return; const d = this.out(); this.tone(d, 880, 880, 0.08, 'square', 0.1); this.tone(d, 660, 660, 0.08, 'square', 0.1, 0.12); }

  // ------------------------------------------------------------------ tension heartbeat (0 = calm .. 1 = tagger on top of you)
  setTension(t: number) { this.tension = Math.max(0, Math.min(1, t)); }
  /** call every frame */
  tick() {
    if (!this.ready) return;
    const c = this.ctx!;
    if (this.tension > 0.08 && c.currentTime >= this.hbAt) {
      const bpm = 62 + this.tension * 90, gap = 60 / bpm, v = 0.2 + this.tension * 0.55;
      const d = this.out(); this.tone(d, 62, 38, 0.16, 'sine', v); this.tone(d, 55, 34, 0.18, 'sine', v * 0.75, 0.17 + 0.04 * (1 - this.tension));
      this.hbAt = c.currentTime + gap;
    }
    if (this.musicStyle) this.musicTick();
  }

  // ------------------------------------------------------------------ music
  private musicId: string | null = null;
  startMusic(mapId: string) {
    if (this.musicId === mapId && this.musicStyle) return;
    this.musicId = mapId;
    this.setMap(mapId);
    this.musicStyle = MUSIC[mapId] ?? MUSIC.training!; this.beat = 0; this.nextBeat = 0;
    if (this.ctx) this.nextBeat = this.ctx.currentTime + 0.1;
  }
  stopMusic() { this.musicStyle = null; this.musicId = null; this.tension = 0; this.stopAllLoops(); }
  private musicTick() {
    const c = this.ctx!, m = this.musicStyle!; if (this.nextBeat === 0) this.nextBeat = c.currentTime + 0.1;
    const stepLen = 60 / (m.bpm * (1 + this.tension * 0.12)) / 2;      // 8th notes; slightly faster under tension
    while (this.nextBeat < c.currentTime + 0.25) { this.musicStep(this.beat++, this.nextBeat, stepLen, m); this.nextBeat += stepLen; }
  }
  private note(root: number, scale: number[], deg: number) { const oct = Math.floor(deg / scale.length); return root * Math.pow(2, (scale[((deg % scale.length) + scale.length) % scale.length]! / 12) + oct); }
  musicNotes = 0;
  private voice(t: number, f: number, dur: number, type: OscillatorType, vol: number, lp = 2400) {
    this.musicNotes++;
    const c = this.ctx!, o = c.createOscillator(), g = c.createGain(), fl = c.createBiquadFilter();
    o.type = type; o.frequency.value = f; fl.type = 'lowpass'; fl.frequency.value = lp;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(fl); fl.connect(g); g.connect(this.music); o.start(t); o.stop(t + dur + 0.05);
  }
  private musicStep(i: number, t: number, len: number, m: MusicStyle) {
    const c = this.ctx!; const bar = Math.floor(i / 16), s = i % 16, k = this.tension;
    const chordRoot = m.bass[bar % m.bass.length]!;
    if (s === 0) { // pad chord for the bar
      for (const deg of [chordRoot, chordRoot + 2, chordRoot + 4]) this.voice(t, this.note(m.root * 2, m.scale, deg), len * 16, m.pad, 0.05 * m.gain, 900 + k * 700);
    }
    if (s % 4 === 0) this.voice(t, this.note(m.root, m.scale, chordRoot), len * 3.5, m.wave === 'sine' ? 'triangle' : 'sawtooth', 0.12 * m.gain, 320);   // bass
    if (m.arp && (s % 2 === 0 || k > 0.5)) {
      const pat = [0, 2, 4, 2, 5, 4, 2, 1][(s >> 1) % 8]! + chordRoot;
      this.voice(t, this.note(m.root * 4, m.scale, pat), len * 1.6, m.wave, 0.045 * m.gain * (0.6 + k * 0.6), 2800);
    }
    if (m.hat && s % 2 === 1) { const d = this.music; this.burst(d, 0.04, 'highpass', 7000, 7000, 0.5, 0.05 * m.gain, t - c.currentTime); }
    if (s === 0 || s === 8) { this.tone(this.music, 70, 35, 0.2, 'sine', 0.22 * m.gain, t - c.currentTime); }       // kick on 1 and 3
    if (m.metal && (s === 4 || s === 12)) { this.burst(this.music, 0.18, 'bandpass', 2600, 2600, 6, 0.1 * m.gain, t - c.currentTime); this.tone(this.music, 880, 880, 0.2, 'square', 0.02 * m.gain, t - c.currentTime); }
    if (k > 0.3 && s % 4 === 2) this.tone(this.music, 60, 60, len * 1.5, 'sawtooth', 0.04 * k * m.gain, t - c.currentTime);
  }
  /** a second distant-music flavour while spectating / in menu */
  menuMood() { this.startMusic('menu'); }
}

export const audio = new AudioEngine();
