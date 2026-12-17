
import { audio } from '../audio/Audio';
import { ARMOR_COLORS, CLASSES, GADGETS, classesFor, HELMET_NAMES, PACK_NAMES, PLAYER_COLORS, SUIT_COLORS, VISOR_COLORS } from '@4dtag/shared';
import { Preview } from './Preview';
import { codeIsValid, isClassAvailable, isUnlocked, saveCode, savedCode } from './unlock';
import {
  DEFAULT_MAP_ID, MAPS, MAX_PLAYERS, MIN_PLAYERS, ROOM_CODE_CHARS, ROOM_CODE_LEN,
  type RoomInfo, type RoundInfo, type ServerMsg,
} from '@4dtag/shared';
import { Renderer } from '../render/Renderer';
import { Input } from '../input/Input';
import { Connection, type ConnStatus } from '../net/Connection';
import { NetGame, type NetStats } from '../game/NetGame';
import { $, h, hex } from './dom';
import { loadName, loadSettings, saveName, saveSettings, type Settings } from './settings';

type Screen = 'menu' | 'join' | 'settings' | 'credits' | 'lobby' | 'game' | 'results' | 'customize';
const ROUND_CHOICES = [60, 120, 180, 300, 600];
const BASE_SENS = 0.0022;

/** Owns every non-gameplay screen and the flow between them: menu -> lobby -> match -> lobby. */
export class App {
  readonly renderer: Renderer;
  readonly input: Input;
  readonly conn = new Connection();
  game: NetGame | null = null;
  room: RoomInfo | null = null;
  myId = 0;
  screen: Screen = 'menu';
  private settings: Settings = loadSettings();
  private ui = $('ui');
  private menuRaf = 0;
  private orbit = 0;
  private busy = false;
  private lastRoomJson = '';
  private intentionalClose = false;
  private wasReconnecting = false;
  private lastStats: NetStats | null = null;
  /** the last finished round, while its results screen is showing */
  private results: RoundInfo | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new Renderer(canvas);
    this.input = new Input(canvas, (locked) => this.onLock(locked));
    this.input.sensitivity = BASE_SENS * this.settings.sensitivity;
    this.renderer.loadMap(MAPS[DEFAULT_MAP_ID]!);
    this.renderer.setQuality(this.settings.quality); this.renderer.setAutoScale(this.settings.autoScale);
    this.initAudio();
    this.conn.setLook(this.settings.look);
    this.conn.cls = { ...this.settings.cls };
    this.conn.unlock = savedCode();
    this.conn.onMessage = (m) => this.onMessage(m);
    this.conn.onStatus = (s, d) => this.onStatus(s, d);
    window.addEventListener('keydown', (e) => {
      if (e.code === 'F3') { e.preventDefault(); this.settings.showStats = !this.settings.showStats; saveSettings(this.settings); this.renderStats(); }
    });
    $('pause').addEventListener('click', () => { if (this.game) this.input.requestLock(); });
    this.startMenuLoop();
    this.showMenu();
    void this.tryResume();
  }

  // ---------------- boot / resume ----------------
  /** After a refresh the tab still holds its session token: resume the seat if the server still has it. */
  private async tryResume() {
    let token: string | null = null;
    try { token = sessionStorage.getItem('4dtag.token'); } catch { /* ignore */ }
    if (!token) return;
    try {
      const resumed = await this.conn.connect(this.playerName());
      if (!resumed) { this.intentionalClose = true; this.conn.close(true); }
    } catch { /* server unreachable: stay on the menu */ }
  }

  // ---------------- helpers ----------------
  private playerName(): string {
    const n = ($('ui').querySelector('#name-input') as HTMLInputElement | null)?.value ?? loadName();
    return n.trim() || loadName() || `Player${Math.floor(100 + Math.random() * 900)}`;
  }

  toast(msg: string, err = false) {
    const t = h('div.toast' + (err ? '.err' : ''), { role: 'status' }, msg);
    $('toasts').append(t);
    setTimeout(() => t.remove(), 3800);
  }

  /** Browsers only allow sound after a user gesture: unlock on the first one, then keep menu music going outside matches. */
  private initAudio() {
    audio.setVolumes(this.settings.master, this.settings.sfx, this.settings.music);
    const unlock = () => { audio.unlock(); if (!this.game) audio.menuMood(); };
    window.addEventListener('pointerdown', unlock, { capture: true });
    window.addEventListener('keydown', unlock, { capture: true });
    document.addEventListener('click', (e) => { if ((e.target as HTMLElement | null)?.closest?.('button, .btn, select')) audio.uiClick(); }, true);
  }

  private setScreen(s: Screen, ...nodes: Node[]) {
    this.screen = s;
    if (s !== 'game' && !this.game) audio.menuMood();
    this.ui.replaceChildren(...nodes);
  }

  private async ensureConnected(): Promise<boolean> {
    if (this.conn.isOpen) return true;
    try { await this.conn.connect(this.playerName()); return true; }
    catch { this.toast('Could not reach the server. Is it running?', true); return false; }
  }

  private async guarded(fn: () => void | Promise<void>) {
    if (this.busy) return;
    this.busy = true;
    try { await fn(); } finally { this.busy = false; }
  }

  /** test hook: when set, the menu background shows this fixed camera */
  shotCam: { x: number; y: number; z: number; yaw: number; pitch: number } | null = null;
  readonly maps = MAPS;

  // ---------------- menu background ----------------
  private startMenuLoop() {
    cancelAnimationFrame(this.menuRaf);
    const cam = this.renderer.camera;
    cam.fov = 70; cam.updateProjectionMatrix();
    let last = performance.now();
    const loop = (now: number) => {
      this.menuRaf = requestAnimationFrame(loop);
      const dt = Math.min((now - last) / 1000, 0.1); last = now;
      audio.tick();
      if (this.shotCam) {
        // test hook: a fixed camera (used by the map screenshot tests)
        const c = this.shotCam; cam.position.set(c.x, c.y, c.z); cam.rotation.order = 'YXZ'; cam.rotation.set(c.pitch, c.yaw, 0);
        this.renderer.followLight(c.x, c.y, c.z);
        this.renderer.render();
        return;
      }
      this.orbit += dt * 0.07;
      const r = 46, cx = Math.cos(this.orbit) * r, cz = Math.sin(this.orbit) * r;
      cam.position.set(cx, 17 + Math.sin(this.orbit * 1.7) * 3, cz);
      cam.lookAt(0, 4, 0);
      this.renderer.followLight(cx, 10, cz);
      this.renderer.render();
    };
    this.menuRaf = requestAnimationFrame(loop);
  }
  private stopMenuLoop() { cancelAnimationFrame(this.menuRaf); this.menuRaf = 0; }

  // ---------------- screens ----------------
  showMenu() {
    const name = h('input.txt', { id: 'name-input', maxLength: 16, placeholder: 'Callsign', value: loadName(), autocomplete: 'off', spellcheck: false, 'aria-label': 'Callsign' });
    name.addEventListener('change', () => { const n = name.value.trim(); saveName(n); if (n && this.conn.isOpen && !this.room) this.conn.send({ t: 'name', name: n }); });
    const btn = (label: string, cls: string, fn: () => void | Promise<void>) => h('button.btn' + (cls ? '.' + cls : ''), { onclick: () => void this.guarded(fn) }, label);
    this.setScreen('menu', h('div.screen', null,
      h('h1.logo', null, '4D', h('span', null, 'TAG')),
      h('p.tag', null, 'Chase · Climb · Bend space'),
      h('div.menu-col', null,
        name,
        btn('Play', 'primary', () => this.quickPlay()),
        btn('Create room', '', () => this.createRoom()),
        btn('Join room', '', () => this.showJoin()),
        btn('Customize', '', () => this.showCustomize(() => this.showMenu())),
        btn('Settings', '', () => this.showSettings()),
        btn('Credits', '', () => this.showCredits()),
      ),
      h('p.footer', null, '2–4 players · desktop browser · Play = quick match, Create = private room with a code'),
    ));
  }

  private commitName() { const n = this.playerName(); saveName(n); return n; }

  private async quickPlay() {
    this.commitName();
    if (!(await this.ensureConnected())) return;
    this.conn.send({ t: 'quick' });
  }
  private async createRoom() {
    this.commitName();
    if (!(await this.ensureConnected())) return;
    this.conn.send({ t: 'create' });
  }

  showJoin(err = '') {
    const code = h('input.txt.code', { maxLength: ROOM_CODE_LEN, placeholder: '•••••', autocomplete: 'off', spellcheck: false, 'aria-label': 'Room code' });
    const errEl = h('p.err', null, err);
    code.addEventListener('input', () => {
      code.value = [...code.value.toUpperCase()].filter((c) => ROOM_CODE_CHARS.includes(c)).join('').slice(0, ROOM_CODE_LEN);
    });
    const submit = () => void this.guarded(async () => {
      if (code.value.length !== ROOM_CODE_LEN) { errEl.textContent = `Enter the ${ROOM_CODE_LEN}-character code.`; return; }
      this.commitName();
      if (!(await this.ensureConnected())) return;
      errEl.textContent = '';
      this.conn.send({ t: 'join', code: code.value });
    });
    code.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
    this.setScreen('join', h('div.screen.card', null,
      h('h2', null, 'Join a room'),
      h('p.hint', null, 'Ask the host for their room code.'),
      h('div', { style: 'margin:16px 0 4px' }, code), errEl,
      h('div.lobby-actions', null, h('button.btn', { onclick: () => this.showMenu() }, 'Back'), h('button.btn.primary', { onclick: submit }, 'Join')),
    ));
    code.focus();
  }

  showSettings() {
    const s = this.settings;
    const sens = h('input', { type: 'range', min: '0.2', max: '3', step: '0.05', value: String(s.sensitivity), 'aria-label': 'Mouse sensitivity' });
    const fov = h('input', { type: 'range', min: '70', max: '110', step: '1', value: String(s.fov), 'aria-label': 'Field of view' });
    const stats = h('input', { type: 'checkbox', checked: s.showStats, id: 'st' });
    const sv = h('span.val', null, `${s.sensitivity.toFixed(2)}×`), fv = h('span.val', null, `${s.fov}°`);
    const qual = h('select.sel', { 'aria-label': 'Graphics quality' }, ...(['low', 'medium', 'high', 'ultra'] as const).map((q) => h('option', { value: q, selected: q === s.quality }, q[0]!.toUpperCase() + q.slice(1))));
    const auto = h('input', { type: 'checkbox', checked: s.autoScale, id: 'au' });
    const vol = (v: number, label: string) => h('input', { type: 'range', min: '0', max: '1', step: '0.05', value: String(v), 'aria-label': label });
    const vm = vol(s.master, 'Master volume'), vs = vol(s.sfx, 'Effects volume'), vmu = vol(s.music, 'Music volume');
    const apply = () => {
      s.quality = qual.value as typeof s.quality; s.autoScale = auto.checked;
      s.master = Number(vm.value); s.sfx = Number(vs.value); s.music = Number(vmu.value);
      this.renderer.setQuality(s.quality); this.renderer.setAutoScale(s.autoScale); audio.setVolumes(s.master, s.sfx, s.music);
      s.sensitivity = Number(sens.value); s.fov = Number(fov.value); s.showStats = stats.checked;
      sv.textContent = `${s.sensitivity.toFixed(2)}×`; fv.textContent = `${s.fov}°`;
      this.input.sensitivity = BASE_SENS * s.sensitivity; saveSettings(s);
    };
    const codeIn = h('input.txt', { type: 'text', placeholder: 'Secret code', autocomplete: 'off', spellcheck: false, maxLength: 64, 'aria-label': 'Secret code' });
    const codeMsg = h('p.hint', null, isUnlocked() ? '★ Secret class unlocked: pick Phantom under Customize → Runner class.' : '');
    const tryCode = () => {
      const c = codeIn.value;
      if (codeIsValid(c)) { saveCode(c); this.conn.sendUnlock(c); codeMsg.textContent = '★ Unlocked! Phantom is now available under Customize → Runner class.'; codeIn.value = ''; this.toast('Secret class unlocked'); }
      else codeMsg.textContent = 'Wrong code.';
    };
    codeIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') tryCode(); });
    for (const el of [sens, fov, stats, qual, auto, vm, vs, vmu]) el.addEventListener('input', apply);
    this.setScreen('settings', h('div.screen.card', { style: 'width:min(460px,92vw)' },
      h('h2', null, 'Settings'),
      h('div.set-row', null, h('label.field', null, 'Mouse sensitivity', sv), sens),
      h('div.set-row', null, h('label.field', null, 'Field of view', fv), fov),
      h('div.set-row', null, h('label.field', null, 'Graphics quality'), qual),
      h('div.set-row', null, h('label.field', { htmlFor: 'au' }, auto, '  Adaptive resolution (keeps the frame rate up)')),
      h('div.set-row', null, h('label.field', null, 'Master volume'), vm),
      h('div.set-row', null, h('label.field', null, 'Effects volume'), vs),
      h('div.set-row', null, h('label.field', null, 'Music volume'), vmu),
      h('div.set-row', null, h('label.field', { htmlFor: 'st' }, stats, '  Show network stats (F3)')),
      h('div.set-row', null, h('label.field', null, 'Secret code'), h('div', { style: 'display:flex;gap:8px' }, codeIn, h('button.btn', { onclick: tryCode }, 'Unlock')), codeMsg),
      h('p.hint', null, 'Settings are saved in this browser and apply immediately.'),
      h('div.lobby-actions', null, h('button.btn.primary', { onclick: () => this.showMenu() }, 'Back')),
    ));
  }

  private preview: Preview | null = null;
  /** Character customisation: live 3D preview + option chips. `back` returns to wherever the player came from. */
  showCustomize(back: () => void) {
    const s = this.settings;
    const slot = this.room?.players.find((p) => p.id === this.myId)?.color ?? PLAYER_COLORS[0]!;
    this.preview?.dispose();
    const pv = this.preview = new Preview(s.look, slot);
    const commit = () => { saveSettings(s); this.conn.setLook(s.look); pv.setLook(s.look); render(); };
    const swatches = (field: 'suit' | 'armor' | 'visor', colors: readonly number[], label: string) => h('div.opt', null,
      h('label.field', null, label),
      h('div.swatches', null, ...colors.map((c, i) => h('button.swatch' + (s.look[field] === i ? '.on' : ''), {
        title: field === 'visor' && i === 0 ? 'Team colour' : `${label} ${i + 1}`, 'aria-label': `${label} ${i + 1}`,
        style: c === 0 ? `background:conic-gradient(${PLAYER_COLORS.map(hex).join(',')},${hex(PLAYER_COLORS[0]!)})` : `background:${hex(c)}`,
        onclick: () => { s.look[field] = i; commit(); },
      }))));
    const chips = (field: 'helmet' | 'pack', names: readonly string[], label: string) => h('div.opt', null,
      h('label.field', null, label),
      h('div.chips', null, ...names.map((n, i) => h('button.chip' + (s.look[field] === i ? '.on' : ''), { onclick: () => { s.look[field] = i; commit(); } }, n))));
    const classRow = (role: 'runner' | 'tagger') => {
      const cur = CLASSES[s.cls[role]];
      return h('div.opt', null,
        h('label.field', null, role === 'runner' ? 'Runner class' : 'Tagger class'),
        h('div.chips', null, ...classesFor(role).filter((c) => isClassAvailable(c.id) || false).map((c) => h('button.chip' + (s.cls[role] === c.id ? '.on' : ''), {
          title: c.blurb, onclick: () => { s.cls[role] = c.id; saveSettings(s); this.conn.setClass(s.cls); render(); },
        }, c.name + (c.id === 'phantom' ? ' ★' : '')))),
        h('p.hint.cls', null, `${cur.blurb} Keys: ${cur.loadout.map((g, i) => `${i + 1} ${GADGETS[g].name}`).join(' · ')}`));
    };
    let tagger = false;
    const render = () => this.setScreen('customize', h('div.screen.card.customize', null,
      h('h2', null, 'Customize your soldier & class'),
      h('div.cust-grid', null,
        h('div.cust-view', null, pv.canvas, h('p.hint', null, 'Drag to rotate'),
          h('button.btn', { onclick: () => { tagger = !tagger; pv.setTagger(tagger); render(); } }, tagger ? 'Preview: Tagger' : 'Preview: Runner')),
        h('div.cust-opts', null,
          swatches('suit', SUIT_COLORS, 'Undersuit'), swatches('armor', ARMOR_COLORS, 'Armour'), swatches('visor', VISOR_COLORS, 'Visor glow'),
          chips('helmet', HELMET_NAMES, 'Helmet'), chips('pack', PACK_NAMES, 'Backpack'),
          classRow('runner'), classRow('tagger'),
          h('p.hint', null, 'Your team colour stays visible on the accents and name tag. The tagger always wears the red hunter armour.'))),
      h('div.lobby-actions', null, h('button.btn.primary', { onclick: () => { this.preview?.dispose(); this.preview = null; back(); } }, 'Done')),
    ));
    render();
  }

  showCredits() {
    this.setScreen('credits', h('div.screen.card', null,
      h('h2', null, 'Credits'),
      h('div.credits', null,
        h('p', null, '4D TAG — a multiplayer first-person tag, parkour and spatial-puzzle game.'),
        h('p', null, 'Built with TypeScript, Three.js (rendering), Rapier (physics), WebSockets (ws) and Vite.'),
        h('p', null, 'All maps, characters and effects are generated procedurally in code; no third-party art assets are used.'),
      ),
      h('div.lobby-actions', null, h('button.btn.primary', { onclick: () => this.showMenu() }, 'Back')),
    ));
  }

  // ---------------- lobby ----------------
  private me() { return this.room?.players.find((p) => p.id === this.myId); }

  private renderLobby() {
    const room = this.room; if (!room) return;
    const me = this.me();
    const isHost = room.hostId === this.myId;
    const cards: HTMLElement[] = [];
    for (let i = 0; i < MAX_PLAYERS; i++) {
      const p = room.players[i];
      if (!p) { cards.push(h('div.pcard.empty', null, h('span.dot', { style: 'background:#555;color:#555' }), h('span.nm', null, 'Waiting for player…'))); continue; }
      cards.push(h('div.pcard' + (p.connected ? '' : '.off'), null,
        h('span.dot', { style: `background:${hex(p.color)};color:${hex(p.color)}` }),
        h('span.nm', null, p.name + (p.id === this.myId ? '  (you)' : '')),
        p.host ? h('span.badge.host', null, 'HOST') : null,
        !p.connected ? h('span.badge.off', null, 'OFFLINE') : p.ready ? h('span.badge.ready', null, 'READY') : h('span.badge.wait', null, 'NOT READY'),
      ));
    }
    const n = room.players.length;
    const allReady = room.players.every((p) => p.ready && p.connected);
    let reason = '';
    if (n < MIN_PLAYERS) reason = `Waiting for at least ${MIN_PLAYERS} players…`;
    else if (!allReady) reason = 'Waiting for everyone to be ready…';
    else if (!isHost) reason = 'Waiting for the host to start…';

    const mapSel = h('select.sel', { disabled: !isHost, 'aria-label': 'Map' }, ...Object.values(MAPS).map((m) => h('option', { value: m.id, selected: m.id === room.settings.mapId }, m.name)));
    mapSel.addEventListener('change', () => this.conn.send({ t: 'settings', mapId: mapSel.value }));
    const choices = ROUND_CHOICES.includes(room.settings.roundSeconds) ? ROUND_CHOICES : [...ROUND_CHOICES, room.settings.roundSeconds].sort((a, b) => a - b);
    const lenSel = h('select.sel', { disabled: !isHost, 'aria-label': 'Round length' }, ...choices.map((s) => h('option', { value: String(s), selected: s === room.settings.roundSeconds }, `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`)));
    lenSel.addEventListener('change', () => this.conn.send({ t: 'settings', roundSeconds: Number(lenSel.value) }));

    const readyBtn = h('button.btn' + (me?.ready ? '.ready-on' : ''), { onclick: () => this.conn.send({ t: 'ready', ready: !me?.ready }) }, me?.ready ? '✓ Ready' : 'Ready up');
    const startBtn = isHost ? h('button.btn.primary', { disabled: !!reason || !allReady || n < MIN_PLAYERS, onclick: () => this.conn.send({ t: 'start' }) }, 'Start match') : null;
    const codeEl = h('div.code', { title: 'Click to copy', onclick: () => void this.copyCode(room.code) }, room.code);

    this.setScreen('lobby', h('div.screen.card.lobby', null,
      h('div.lobby-head', null,
        h('div.codebox', null, h('small', null, room.isPublic ? 'Quick match room' : 'Private room code — share it'), codeEl),
        h('button.btn', { onclick: () => void this.copyCode(room.code) }, 'Copy code'),
      ),
      h('div.lobby-grid', null,
        h('div', null, h('label.field', null, `Players ${n}/${MAX_PLAYERS}`), h('div.players', null, ...cards)),
        h('div', null,
          h('label.field', null, 'Map'), mapSel,
          h('div', { style: 'height:12px' }),
          h('label.field', null, 'Round length'), lenSel,
          h('p.hint', null, isHost ? 'You are the host: you choose the map and round length.' : 'Only the host can change these.'),
        ),
      ),
      h('p.hint', null, reason),
      h('div.lobby-actions', null,
        h('button.btn.danger', { onclick: () => this.leaveRoom() }, 'Leave room'),
        h('button.btn', { onclick: () => this.showCustomize(() => this.renderLobby()) }, 'Customize'),
        readyBtn, startBtn,
      ),
    ));
  }

  private async copyCode(code: string) {
    try { await navigator.clipboard.writeText(code); this.toast('Room code copied'); }
    catch { this.toast(`Room code: ${code}`); }
  }

  private leaveRoom() {
    this.endGame(false);
    this.conn.send({ t: 'leave' });
  }

  // ---------------- messages ----------------
  private onMessage(m: ServerMsg) {
    switch (m.t) {
      case 'welcome': this.myId = m.id; break;
      case 'room': {
        const json = JSON.stringify(m.room);
        const phaseChanged = this.room?.phase !== m.room.phase;
        this.room = m.room;
        if (json === this.lastRoomJson) break;
        if (this.results && m.room.phase === 'playing') { this.lastRoomJson = json; this.showResults(this.results); break; }
        this.lastRoomJson = json;
        if (m.room.phase === 'lobby') {
          if (this.game) this.endGame(true);
          else this.renderLobby();
        } else if (phaseChanged && !this.game) {
          // match is starting: the 'match' message follows; keep showing the lobby until then
          this.renderLobby();
        }
        break;
      }
      case 'match': this.results = null; this.startGame(m); break;
      case 'round': {
        this.game?.setRound(m.round);
        if (m.round.phase === 'over') this.showResults(m.round); else if (this.results) { this.results = null; this.ui.replaceChildren(); }
        break;
      }
      case 'snap': this.game?.onSnapshot(m); break;
      case 'fx': this.game?.onFx(m); break;
      case 'left': {
        this.room = null; this.lastRoomJson = '';
        this.endGame(false);
        this.showMenu();
        break;
      }
      case 'notice': this.toast(m.msg); break;
      case 'error': {
        this.toast(m.msg, true);
        if (this.screen === 'join') this.showJoin(m.msg);
        if (m.code === 'version') { this.intentionalClose = true; this.conn.close(false); }
        break;
      }
      default: break;
    }
  }

  private onStatus(s: ConnStatus, detail?: string) {
    const banner = $('banner');
    if (s === 'reconnecting') { this.wasReconnecting = true; banner.hidden = false; banner.textContent = 'Connection lost — reconnecting…'; }
    else if (s === 'open') { banner.hidden = true; if (this.wasReconnecting) { this.wasReconnecting = false; this.toast('Reconnected'); } }
    else if (s === 'closed') {
      banner.hidden = true; this.wasReconnecting = false;
      if (this.intentionalClose) { this.intentionalClose = false; return; }
      if (this.room || this.game) {
        this.room = null; this.lastRoomJson = ''; this.endGame(false); this.showMenu();
        this.toast(detail ?? 'Disconnected from the server', true);
      }
    }
  }

  // ---------------- match ----------------
  private startGame(m: Extract<ServerMsg, { t: 'match' }>) {
    this.stopMenuLoop();
    this.game?.dispose();
    this.input.sensitivity = BASE_SENS * this.settings.sensitivity;
    try {
      this.game = new NetGame(this.renderer, this.conn, this.input, m.mapId, this.myId, m.players, { fov: this.settings.fov });
    } catch (e) {
      console.error(e); this.game = null; this.toast('Could not start the match: ' + (e as Error).message, true);
      this.startMenuLoop(); return;
    }
    this.game.onStats = (s) => { this.lastStats = s; this.renderStats(); };
    this.screen = 'game';
    this.ui.replaceChildren();
    $('hud').hidden = false;
    this.renderStats();
    this.showPause(true);
  }

  /** Tear the match down. backToLobby: show the lobby afterwards (the room still exists). */
  private endGame(backToLobby: boolean) {
    const had = !!this.game;
    this.results = null;
    this.game?.dispose(); this.game = null;
    $('hud').hidden = true; $('pause').hidden = true;
    if (document.pointerLockElement) document.exitPointerLock();
    if (had && this.menuRaf === 0) this.startMenuLoop();
    if (had && backToLobby) { this.renderer.loadMap(MAPS[this.room?.settings.mapId ?? DEFAULT_MAP_ID] ?? MAPS[DEFAULT_MAP_ID]!); this.renderLobby(); }
  }

  private onLock(locked: boolean) {
    if (!this.game) return;
    if (this.results) { $('pause').hidden = true; return; }
    $('pause').hidden = locked;
    if (!locked) this.showPause(false);
  }

  private showResults(round: RoundInfo) {
    this.results = round;
    $('pause').hidden = true;
    if (document.pointerLockElement) document.exitPointerLock();
    const me = round.players.find((p) => p.id === this.myId);
    const iWon = !!me && ((me.role === 'tagger') === (round.winner === 'tagger'));
    const isHost = this.room?.hostId === this.myId;
    const nameOf = (id: number) => this.room?.players.find((p) => p.id === id);
    const rows = [...round.players].sort((a, b) => (b.role === 'tagger' ? 1 : 0) - (a.role === 'tagger' ? 1 : 0)).map((p) => {
      const info = nameOf(p.id);
      const dot = h('span.dot', { style: `background:${hex(info?.color ?? 0xffffff)}` });
      return h('tr' + (p.id === this.myId ? '.me' : ''), null,
        h('td.nm', null, dot, (info?.name ?? 'Player') + (p.id === this.myId ? ' (you)' : '')),
        h('td' + (p.role === 'tagger' ? '.role-t' : ''), null, p.role === 'tagger' ? 'TAGGER' : 'Runner'),
        h('td', null, p.role === 'tagger' ? String(p.captures) : '–'),
        h('td', null, p.role === 'runner' ? String(p.timesCaught) + (p.eliminated ? ' ✖' : '') : '–'),
        h('td', null, p.role === 'runner' ? String(p.rescues) : '–'),
        h('td', null, p.role === 'runner' ? `${p.survived.toFixed(0)} s` : '–'),
      );
    });
    this.setScreen('results', h('div.screen.card.results', null,
      h('h2' + (iWon ? '.win' : '.lose'), null, iWon ? 'VICTORY' : 'DEFEAT'),
      h('div.side', null, round.winner === 'tagger' ? 'The tagger wins' : 'The runners win'),
      h('p.why', null, round.reason),
      h('table.score', null,
        h('thead', null, h('tr', null, h('th', null, 'Player'), h('th', null, 'Role'), h('th', null, 'Tags'), h('th', null, 'Caught'), h('th', null, 'Rescues'), h('th', null, 'Survived'))),
        h('tbody', null, ...rows)),
      h('p.hint', null, isHost ? '' : 'Waiting for the host to choose what happens next…'),
      h('div.lobby-actions', null,
        h('button.btn.danger', { onclick: () => this.leaveRoom() }, 'Leave room'),
        isHost ? h('button.btn', { onclick: () => this.conn.send({ t: 'to_lobby' }) }, 'Back to lobby') : null,
        isHost ? h('button.btn.primary', { onclick: () => this.conn.send({ t: 'rematch' }) }, 'Rematch') : null,
      ),
    ));
  }

  private showPause(first: boolean) {
    const pause = $('pause'); pause.hidden = false;
    pause.querySelector('h2')!.textContent = first ? 'Match ready' : 'Paused';
    pause.querySelector('.cta')!.textContent = first ? 'Click to start' : 'Click to resume';
    const actions = $('pause-actions'); actions.replaceChildren();
    const stop = (fn: () => void) => (e: Event) => { e.stopPropagation(); fn(); };
    actions.append(h('button.btn.danger', { onclick: stop(() => this.leaveRoom()) }, 'Leave room'));
    if (this.room?.hostId === this.myId) actions.append(h('button.btn', { onclick: stop(() => this.conn.send({ t: 'to_lobby' })) }, 'End match → lobby'));
  }

  private renderStats() {
    const el = $('netstats');
    el.hidden = !this.settings.showStats || !this.game;
    const s = this.lastStats;
    if (!el.hidden && s) el.textContent = `ping ${s.rtt.toFixed(0)} ms\nsnapshots ${s.snapsPerSec.toFixed(1)}/s  buffer ${s.bufferMs.toFixed(0)} ms\npending inputs ${s.pending}\ncorrections ${s.corrections}  last ${(s.lastErr * 100).toFixed(1)} cm  max ${(s.maxErr * 100).toFixed(1)} cm\nplayers ${s.remotes + 1}`;
  }

  /** Test/debug hook */
  debug() { return { screen: this.screen, room: this.room, myId: this.myId, game: this.game, conn: this.conn }; }
}

