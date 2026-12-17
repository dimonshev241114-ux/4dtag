import {
  DEFAULT_CLASSES, DEFAULT_MAP_ID, LOCKED_CLASSES, MAX_PLAYERS, MIN_PLAYERS, PLAYER_COLORS, ROUND_SECONDS_DEFAULT, SNAPSHOT_EVERY,
  type ErrorCode, type GadgetId, type RoomInfo, type RoomPhase, type RoomSettings, type ClassId, type ServerMsg,
} from '@4dtag/shared';
import { GameSim } from './GameSim';
import { Round, pickTagger } from './Round';
import { GadgetSystem } from './Gadgets';
import type { Session } from './Session';
import { log } from './log';
import { CONFIG } from './config';

/** A lobby plus (while playing) the authoritative match simulation. Sockets live in Session; this holds the rules. */
export class Room {
  phase: RoomPhase = 'lobby';
  members: Session[] = [];
  hostId = -1;
  settings: RoomSettings = { mapId: DEFAULT_MAP_ID, roundSeconds: ROUND_SECONDS_DEFAULT };
  sim: GameSim | null = null;
  round: Round | null = null;
  gadgets: GadgetSystem | null = null;
  private matchClasses = new Map<number, ClassId>();
  private lastTagger: number | null = null;
  readonly createdAt = Date.now();

  constructor(readonly code: string, readonly isPublic: boolean, private onEmpty: (r: Room) => void) {}

  info(): RoomInfo {
    return {
      code: this.code, phase: this.phase, hostId: this.hostId, isPublic: this.isPublic, settings: { ...this.settings },
      players: this.members.map((m) => ({ id: m.id, name: m.name, ready: m.ready, connected: m.connected, host: m.id === this.hostId, color: PLAYER_COLORS[m.slot % PLAYER_COLORS.length]!, look: m.look })),
    };
  }

  broadcast(msg: ServerMsg): void { for (const m of this.members) m.send(msg); }
  broadcastRoom(): void { this.broadcast({ t: 'room', room: this.info() }); }
  notice(msg: string): void { this.broadcast({ t: 'notice', msg }); }

  isFull(): boolean { return this.members.length >= MAX_PLAYERS; }

  // ---------- membership ----------
  join(s: Session): ErrorCode | null {
    if (this.phase !== 'lobby') return 'room_in_progress';
    if (this.isFull()) return 'room_full';
    const used = new Set(this.members.map((m) => m.slot));
    let slot = 0; while (used.has(slot)) slot++;
    s.slot = slot; s.ready = false; s.room = this;
    this.members.push(s);
    if (this.hostId < 0) this.hostId = s.id;
    log(`room ${this.code}: ${s.name}#${s.id} joined (${this.members.length}/${MAX_PLAYERS})`);
    this.notice(`${s.name} joined`);
    this.broadcastRoom();
    return null;
  }

  leave(s: Session, why = 'left'): void {
    const i = this.members.indexOf(s);
    if (i < 0) return;
    this.members.splice(i, 1);
    s.room = null; s.ready = false; s.slot = -1;
    this.sim?.removePlayer(s.id);
    this.round?.removePlayer(s.id);
    this.gadgets?.remove(s.id);
    log(`room ${this.code}: ${s.name}#${s.id} ${why} (${this.members.length} left)`);
    if (this.members.length === 0) { this.destroy(); this.onEmpty(this); return; }
    if (s.id === this.hostId) this.migrateHost();
    this.notice(`${s.name} ${why}`);
    if (this.phase === 'playing' && this.members.length < MIN_PLAYERS) this.toLobby('Not enough players to continue');
    else this.broadcastRoom();
  }

  /** Called when a member's socket drops (they keep their seat during the grace period). */
  memberDisconnected(s: Session): void {
    if (s.id === this.hostId) this.migrateHost();
    this.notice(`${s.name} disconnected`);
    this.broadcastRoom();
  }

  private migrateHost(): void {
    const next = this.members.find((m) => m.connected) ?? this.members[0];
    if (!next) return;
    this.hostId = next.id;
    this.notice(`${next.name} is now the host`);
  }

  /** A returning player (new socket, same session) is brought back up to date. */
  resume(s: Session): void {
    s.send({ t: 'room', room: this.info() });
    if (this.phase === 'playing' && this.sim?.has(s.id)) {
      this.sim.resetInputStream(s.id);
      s.send(this.matchMsg());
      if (this.round) s.send({ t: 'round', round: this.round.info() });
      this.notice(`${s.name} reconnected`);
    }
    this.broadcastRoom();
  }

  // ---------- lobby actions ----------
  setReady(s: Session, ready: boolean): ErrorCode | null {
    if (this.phase !== 'lobby') return 'wrong_phase';
    s.ready = ready;
    this.broadcastRoom();
    return null;
  }

  setSettings(s: Session, patch: { mapId?: string; roundSeconds?: number }): ErrorCode | null {
    if (s.id !== this.hostId) return 'not_host';
    if (this.phase !== 'lobby') return 'wrong_phase';
    if (patch.mapId !== undefined) this.settings.mapId = patch.mapId;
    if (patch.roundSeconds !== undefined) this.settings.roundSeconds = patch.roundSeconds;
    this.broadcastRoom();
    return null;
  }

  rename(s: Session, name: string): ErrorCode | null {
    if (this.phase !== 'lobby') return 'wrong_phase';
    s.name = name;
    this.broadcastRoom();
    return null;
  }

  start(s: Session): ErrorCode | null {
    if (s.id !== this.hostId) return 'not_host';
    if (this.phase !== 'lobby') return 'wrong_phase';
    if (this.members.length < MIN_PLAYERS) return 'need_players';
    if (!this.members.every((m) => m.connected && m.ready)) return 'not_ready';
    this.beginMatch();
    return null;
  }

  /** Host: play again with the same players (new tagger, fresh positions) once a round is over. */
  rematch(s: Session): ErrorCode | null {
    if (s.id !== this.hostId) return 'not_host';
    if (this.phase !== 'playing' || this.round?.phase !== 'over') return 'wrong_phase';
    if (this.members.length < MIN_PLAYERS) return 'need_players';
    this.sim?.dispose(); this.sim = null; this.round = null; this.gadgets = null;
    this.beginMatch();
    return null;
  }

  private beginMatch(): void {
    const sim = new GameSim(this.settings.mapId);
    this.sim = sim;
    for (const m of this.members) sim.addPlayer(m.id, m.slot);
    const names = (id: number) => this.members.find((m) => m.id === id)?.name ?? 'Someone';
    const tagger = pickTagger(this.members.map((m) => m.id), this.lastTagger);
    this.lastTagger = tagger;
    this.round = new Round(sim, this.members.map((m) => m.id), tagger, this.settings.roundSeconds, { name: names, notice: (msg) => this.notice(msg) }, CONFIG.countdownSeconds, CONFIG.maxCaptures);
    const round = this.round;
    this.matchClasses = new Map(this.members.map((m) => {
      let c = round.roleOf(m.id) === 'tagger' ? m.classes.tagger : m.classes.runner;
      if (LOCKED_CLASSES.includes(c) && !m.unlocked) c = DEFAULT_CLASSES[round.roleOf(m.id) === 'tagger' ? 'tagger' : 'runner'];   // locked class without the code
      return [m.id, c];
    }));
    this.gadgets = new GadgetSystem(sim, this.round, (msg) => this.broadcast(msg), this.matchClasses);
    this.phase = 'playing';
    log(`room ${this.code}: match started on ${this.settings.mapId} with ${this.members.length} players, tagger ${names(tagger)}`);
    this.broadcastRoom();
    const match = this.matchMsg();
    for (const m of this.members) m.send(match);
    this.broadcast({ t: 'round', round: this.round.info() });
    this.round.dirty = false;
  }

  private matchMsg(): ServerMsg {
    const sim = this.sim!;
    return {
      t: 'match', mapId: this.settings.mapId, tick: sim.tickCount,
      players: this.members.filter((m) => sim.has(m.id)).map((m) => ({ id: m.id, name: m.name, color: PLAYER_COLORS[m.slot % PLAYER_COLORS.length]!, look: m.look, state: sim.fullState(m.id), cls: this.matchClasses.get(m.id) })),
    };
  }

  /** Host (or the server, with s=null) ends the match and everyone returns to the lobby, un-readied. */
  toLobby(reason?: string, s: Session | null = null): ErrorCode | null {
    if (s && s.id !== this.hostId) return 'not_host';
    if (this.phase !== 'playing') return s ? 'wrong_phase' : null;
    this.sim?.dispose(); this.sim = null; this.round = null; this.gadgets = null;
    this.phase = 'lobby';
    for (const m of this.members) m.ready = false;
    log(`room ${this.code}: back to lobby${reason ? ` (${reason})` : ''}`);
    if (reason) this.notice(reason);
    this.broadcastRoom();
    return null;
  }

  // ---------- match ----------
  onUse(s: Session, g: GadgetId): string | null {
    if (this.phase !== 'playing' || !this.gadgets) return 'No match in progress';
    const r = this.gadgets.use(s.id, g);
    return r.ok ? null : r.why;
  }

  onInput(s: Session, wire: unknown[]): void {
    if (this.phase !== 'playing' || !this.sim?.has(s.id)) return;
    s.invalidCmds += this.sim.pushInputs(s.id, wire);
  }

  tick(): void {
    const sim = this.sim, round = this.round, gadgets = this.gadgets;
    if (!sim || !round || !gadgets) return;
    sim.tick();
    round.tick();
    gadgets.tick();
    if (round.dirty) { round.dirty = false; this.broadcast({ t: 'round', round: round.info() }); }
    if (sim.tickCount % SNAPSHOT_EVERY !== 0) return;
    const snaps = sim.snapshots(round.snapField(), {
      canSee: (v, t) => round.canSee(v, t) && gadgets.canSee(v, t),
      flags: (id) => gadgets.flags(id),
      gadget: (id) => gadgets.status(id),
      decoys: gadgets.decoyField(),
    });
    for (const m of this.members) { const snap = snaps.get(m.id); if (snap) m.sendSnapshot(snap); }
  }

  destroy(): void {
    this.sim?.dispose(); this.sim = null; this.round = null; this.gadgets = null;
  }
}
