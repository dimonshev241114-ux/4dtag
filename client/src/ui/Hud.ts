import { GADGETS, GADGET_ORDER, gadgetsFor, type GadgetId, type PlayerState, type Role, type RoundInfo, MOVE2 } from '@4dtag/shared';

/** DOM HUD. Only writes to the DOM when a value actually changes (no per-frame layout churn). */
export class Hud {
  private cache = new Map<string, string>();
  private el = (id: string) => document.getElementById(id)!;
  private set(id: string, text: string, cls?: string) {
    const key = text + '|' + (cls ?? '');
    if (this.cache.get(id) === key) return;
    this.cache.set(id, key);
    const e = this.el(id); e.textContent = text; if (cls !== undefined) e.className = 'pill ' + cls;
  }

  /** Roster in the top-right: coloured dot + name; the local player is marked. */
  setRoster(players: { id: number; name: string; color: number }[], selfId: number) {
    const el = document.getElementById('roster'); if (!el) return;
    el.textContent = '';
    for (const p of players) {
      const row = document.createElement('div'); row.className = 'rrow';
      const dot = document.createElement('i'); dot.style.background = '#' + p.color.toString(16).padStart(6, '0');
      const nm = document.createElement('span'); nm.textContent = p.name + (p.id === selfId ? '  (you)' : '');
      row.append(dot, nm); el.append(row);
    }
  }

  /** Role / timer / prison / rescue indicators. `left` is seconds remaining in the current phase. */
  setRound(round: RoundInfo | null, selfId: number, left: number, rescue: number) {
    const hud = this.el('hud');
    if (!round) return;
    const me = round.players.find((p) => p.id === selfId);
    const tagger = me?.role === 'tagger';
    hud.classList.toggle('is-tagger', !!tagger);
    hud.classList.toggle('spectating', !!me?.eliminated);
    const roleTxt = !me ? 'SPECTATOR' : me.eliminated ? 'ELIMINATED' : tagger ? 'TAGGER' : me.caught ? 'IMPRISONED' : 'RUNNER';
    this.set('role-pill', roleTxt, tagger ? 'tagger' : me?.caught || me?.eliminated ? 'caught' : 'runner');
    const lives = me && !tagger ? Math.max(0, round.maxCaptures - me.timesCaught) : -1;
    this.set('lives-pill', lives < 0 ? '' : 'LIVES ' + '♥'.repeat(lives) + '♡'.repeat(round.maxCaptures - lives), lives === 1 ? 'low' : '');
    const t = Math.max(0, Math.ceil(left));
    const txt = round.phase === 'over' ? 'ROUND OVER' : `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
    const tm = this.el('timer');
    if (tm.textContent !== txt) tm.textContent = txt;
    tm.classList.toggle('low', round.phase === 'active' && t <= 15);
    const jailed = round.players.filter((p) => p.caught).length;
    const runners = round.players.filter((p) => p.role === 'runner' && !p.eliminated).length;
    this.set('prison-pill', `PRISON ${jailed}/${runners}`, jailed > 0 ? 'on' : '');
    const r = this.el('rescue'); r.hidden = !(rescue > 0);
    if (rescue > 0) { const w = Math.round(rescue * 100) + '%'; const b = this.el('rescue-bar'); if (b.style.width !== w) b.style.width = w; }
  }

  private gadgetRole: string | null = null;
  private slots = new Map<GadgetId, { root: HTMLElement; cd: HTMLElement; st: HTMLElement }>();

  /** (Re)build the gadget list for a role (null/none clears it). */
  buildGadgets(role: Role | 'none', loadout?: GadgetId[]) {
    const sig = role + ':' + (loadout?.join(',') ?? '');
    if (this.gadgetRole === sig) return;
    this.gadgetRole = sig; this.slots.clear();
    const box = this.el('gadgets'); box.textContent = '';
    if (role === 'none') return;
    (loadout ?? gadgetsFor(role)).forEach((g, idx) => {
      const def = GADGETS[g];
      const root = document.createElement('div'); root.className = 'gslot ready'; root.title = def.blurb;
      const k = document.createElement('span'); k.className = 'k'; k.textContent = String(idx + 1);
      const nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = def.name;
      const st = document.createElement('span'); st.className = 'st';
      const cd = document.createElement('i'); cd.className = 'cd';
      root.append(cd, k, nm, st); box.append(root); this.slots.set(g, { root, cd, st });
    });
  }

  /** Flashbang: white screen that holds, then fades out over the remaining time. */
  whiteout(seconds: number) {
    const el = this.el('whiteout');
    el.style.transition = 'none'; el.style.opacity = '1';
    window.setTimeout(() => { el.style.transition = `opacity ${Math.max(0.3, seconds * 0.65)}s ease-out`; el.style.opacity = '0'; }, Math.max(80, seconds * 350));
  }

  /** status = [cooldown s, active s, ammo] per gadget in GADGET_ORDER (ammo -1 = n/a). */
  setGadgets(status: number[]) {
    for (const [g, el] of this.slots) {
      const i = GADGET_ORDER.indexOf(g) * 3;
      const cd = status[i] ?? 0, active = status[i + 1] ?? 0, ammo = status[i + 2] ?? -1;
      const total = GADGETS[g].cooldown;
      const empty = ammo === 0;
      const cls = 'gslot ' + (empty ? 'empty' : active > 0 ? 'active' : cd > 0 ? 'cool' : 'ready');
      if (el.root.className !== cls) el.root.className = cls;
      const txt = (ammo >= 0 ? `×${ammo} ` : '') + (active > 0 ? `${active.toFixed(0)}s` : cd > 0 ? `${cd.toFixed(0)}s` : empty ? '' : 'READY');
      if (el.st.textContent !== txt) el.st.textContent = txt;
      const w = cd > 0 ? Math.round((cd / total) * 100) + '%' : '0%';
      if (el.cd.style.width !== w) el.cd.style.width = w;
    }
  }

  /** Screen-edge tints for gadget effects on the local player. */
  setEffects(ghost: boolean, slowed: boolean, boosted: boolean) {
    const h = this.el('hud');
    h.classList.toggle('ghost', ghost); h.classList.toggle('slowed', slowed); h.classList.toggle('boosted', boosted);
  }

  /** Large centred message (null clears it). */
  centre(big: string | null, small = '') {
    const key = (big ?? '') + '|' + small;
    if (this.cache.get('centre') === key) return;
    this.cache.set('centre', key);
    const el = this.el('center-msg'); el.textContent = '';
    if (!big) return;
    const b = document.createElement('div'); b.className = 'big'; b.textContent = big;
    el.append(b);
    if (small) { const sm = document.createElement('div'); sm.className = 'small'; sm.textContent = small; el.append(sm); }
  }

  /** Spectator bar: who we are watching (null hides it). */
  spectate(name: string | null, canSwitch: boolean) {
    const el = this.el('spec');
    const key = name === null ? '' : name + '|' + canSwitch;
    if (this.cache.get('spec') === key) return;
    this.cache.set('spec', key);
    el.hidden = name === null; el.textContent = '';
    if (name === null) return;
    el.append(document.createTextNode(`Spectating ${name}`));
    const sm = document.createElement('small'); sm.textContent = canSwitch ? 'Click or ← / → to switch runner' : 'No other runners to watch'; el.append(sm);
  }

  flash(kind: 'red' | 'green' | 'blue') {
    const f = this.el('flash'); f.className = '';
    void f.offsetWidth; // restart the transition
    f.className = kind;
    requestAnimationFrame(() => requestAnimationFrame(() => { f.className = ''; }));
  }

  /** Dimension / shift countdown pill and the gravity-zone pill. `dim` is null on maps without dimensions. */
  setWorld(dim: 0 | 1 | null, shiftIn: number, warn: number, gravity: number) {
    if (dim === null) this.set('dim-pill', '', '');
    else if (shiftIn >= 0 && shiftIn <= warn) this.set('dim-pill', `SHIFT IN ${Math.ceil(shiftIn)}`, 'warn');
    else this.set('dim-pill', `DIMENSION ${dim}` + (shiftIn >= 0 ? `  ·  ${Math.ceil(shiftIn)}s` : ''), dim === 1 ? 'd1' : 'd0');
    if (gravity === 1) this.set('zone-pill', '', '');
    else if (gravity < 0) this.set('zone-pill', 'UPDRAFT', 'zone');
    else if (gravity < 1) this.set('zone-pill', `LOW GRAVITY  ${gravity.toFixed(1)}×`, 'zone');
    else this.set('zone-pill', `HEAVY GRAVITY  ${gravity.toFixed(1)}×`, 'zone');
  }

  update(s: PlayerState, fps: number) {
    const sp = Math.hypot(s.vel.x, s.vel.z);
    const h = s.hook;
    if (h.phase === 2) this.set('p-hook', 'GRAPPLE  ·  ATTACHED', 'on');
    else if (h.phase === 1) this.set('p-hook', 'GRAPPLE  ·  FIRING', 'on');
    else if (s.hookCd > 0) this.set('p-hook', `GRAPPLE  ·  ${s.hookCd.toFixed(1)}s`, 'cool');
    else this.set('p-hook', 'GRAPPLE  ·  READY', 'ready');
    const hookPct = h.phase !== 0 ? 100 : s.hookCd > 0 ? Math.round((1 - s.hookCd / MOVE2.hook.cooldown) * 100) : 100;
    const bar = this.el('hook-bar'); const w = hookPct + '%'; if (bar.style.width !== w) bar.style.width = w;

    this.set('p-jump', s.airJumps > 0 ? 'AIR JUMP ●' : 'AIR JUMP ○', s.airJumps > 0 ? 'ready' : 'cool');
    const mode = s.wallRunning ? 'WALL RUN' : s.slideTime > 0 ? 'SLIDE' : s.crouched ? 'CROUCH' : s.grounded ? (sp > 7 ? 'SPRINT' : sp > 0.5 ? 'RUN' : 'IDLE') : 'AIR';
    this.set('p-mode', mode, s.wallRunning || s.slideTime > 0 ? 'on' : '');
    this.set('speed', `${sp.toFixed(1)} m/s`);
    this.set('fps', `${fps} fps`);
  }
}
