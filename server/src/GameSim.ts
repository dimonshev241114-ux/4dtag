import { PhysicsWorld, cmdFromWire, encodeFull, encodeView, freezeCmd, getMap, newPlayerState, stepPlayer, teleportPlayer, resolveDimensionOverlap, type Dim, type Vec3, type InputCmd, type MapDef, type PlayerBody, type PlayerState, type ServerMsg } from '@4dtag/shared';
import { CONFIG } from './config';

interface SimPlayer {
  id: number;
  slot: number;
  state: PlayerState;
  pb: PlayerBody;
  queue: InputCmd[];
  /** highest seq accepted into the queue (dedupe / ordering) */
  lastRecv: number;
  /** seq of the last command actually simulated (sent back as the ack) */
  lastProcessed: number;
  credit: number;
  evAccum: number;
  /** movement locked (countdown): look direction still updates */
  frozen: boolean;
}

export interface SnapshotExtras {
  /** may `viewer` be told about `target` at all? */
  canSee?: (viewer: number, target: number) => boolean;
  /** extra RemoteView flag bits for a player (invisible, slowed, ...) */
  flags?: (id: number) => number;
  /** per-player gadget status numbers */
  gadget?: (id: number) => number[];
  /** decoys visible to everyone */
  decoys?: number[][];
}

/** The authoritative simulation of one match. Pure game logic: no sockets. */
export class GameSim {
  readonly map: MapDef;
  readonly phys: PhysicsWorld;
  tickCount = 0;
  private players = new Map<number, SimPlayer>();

  constructor(mapId: string) {
    const map = getMap(mapId);
    if (!map) throw new Error(`unknown map ${mapId}`);
    this.map = map;
    this.phys = new PhysicsWorld(map);
  }

  addPlayer(id: number, slot: number): void {
    const spawn = this.map.spawns[slot % this.map.spawns.length]!;
    const state = newPlayerState(spawn);
    const pb = this.phys.addPlayer(state.pos);
    this.players.set(id, { id, slot, state, pb, queue: [], lastRecv: -1, lastProcessed: -1, credit: 1, evAccum: 0, frozen: false });
  }

  removePlayer(id: number): void {
    const p = this.players.get(id);
    if (!p) return;
    this.phys.removePlayer(p.pb);
    this.players.delete(id);
  }

  has(id: number): boolean { return this.players.has(id); }
  count(): number { return this.players.size; }
  stateOf(id: number): PlayerState | undefined { return this.players.get(id)?.state; }
  get dimension(): Dim { return this.phys.dimension; }
  /** Flip the world to a dimension and move anyone standing inside newly solid geometry. Returns how many players were moved. */
  setDimension(d: Dim): number {
    if (d === this.phys.dimension) return 0;
    this.phys.setDimension(d);
    let moved = 0;
    for (const p of this.players.values()) if (resolveDimensionOverlap(p.state, p.pb, this.phys)) moved++;
    return moved;
  }
  setSpeedMul(id: number, mul: number): void { const p = this.players.get(id); if (p) p.state.speedMul = mul; }
  /** Raycast against the static map from an arbitrary point (players never block rays). */
  rayFrom(id: number, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, max: number): number | null {
    const p = this.players.get(id) ?? this.players.values().next().value;
    if (!p) return null;
    return this.phys.raycast(p.pb, ox, oy, oz, dx, dy, dz, max)?.toi ?? null;
  }
  /** Move to a feet position but keep momentum (used by the teleporter gadget). */
  blinkTo(id: number, feet: Vec3): void {
    const p = this.players.get(id); if (!p) return;
    const v = { ...p.state.vel };
    teleportPlayer(p.state, p.pb, this.phys, feet);
    p.state.vel = v;
  }
  setFrozen(id: number, frozen: boolean): void { const p = this.players.get(id); if (p) p.frozen = frozen; }
  ids(): number[] { return [...this.players.keys()]; }
  /** Move a player (feet position) and clear momentum / ability state. Clients adopt it from the next snapshot. */
  teleport(id: number, feet: Vec3): void {
    const p = this.players.get(id);
    if (p) teleportPlayer(p.state, p.pb, this.phys, feet);
  }
  fullState(id: number): number[] { return encodeFull(this.players.get(id)!.state); }

  /** A reconnecting client restarts its sequence numbers; forget the old ones. */
  resetInputStream(id: number): void {
    const p = this.players.get(id);
    if (!p) return;
    p.queue.length = 0; p.lastRecv = -1; p.lastProcessed = -1; p.credit = 1;
  }

  /** Queue wire commands. Returns how many were invalid (malformed) so the caller can punish abuse. */
  pushInputs(id: number, wire: unknown[]): number {
    const p = this.players.get(id);
    if (!p) return 0;
    let invalid = 0;
    for (const w of wire) {
      const cmd = cmdFromWire(w);
      if (!cmd) { invalid++; continue; }
      if (cmd.seq <= p.lastRecv) continue; // duplicate / replayed
      p.lastRecv = cmd.seq;
      p.queue.push(cmd);
      if (p.queue.length > CONFIG.maxInputQueue) p.queue.shift(); // keep latency bounded: drop the oldest
    }
    return invalid;
  }

  /**
   * One 60 Hz step. A player's simulation only advances by commands the client actually sent, and never faster than
   * server time allows: each tick grants 1 credit (banked up to maxCredit), each command costs 1. A client that
   * sends commands faster than real time just fills its queue; it cannot gain speed.
   */
  tick(): void {
    this.tickCount++;
    for (const p of this.players.values()) {
      p.credit = Math.min(p.credit + 1, CONFIG.maxCredit);
      let n = 0;
      while (p.credit >= 1 && p.queue.length > 0 && n < CONFIG.maxCatchupPerTick) {
        const raw = p.queue.shift()!;
        const cmd = p.frozen ? freezeCmd(raw) : raw;
        stepPlayer(p.state, cmd, p.pb, this.phys);
        p.lastProcessed = raw.seq;
        p.evAccum |= p.state.events;
        p.credit -= 1; n++;
      }
    }
  }

  /** Build one snapshot message per player id (views of others are encoded once). */
  snapshots(round: number[], x: SnapshotExtras = {}): Map<number, ServerMsg> {
    const canSee = x.canSee ?? (() => true);
    const views = new Map<number, number[]>();
    for (const p of this.players.values()) views.set(p.id, encodeView(p.id, p.state, p.evAccum, x.flags?.(p.id) ?? 0));
    const out = new Map<number, ServerMsg>();
    for (const p of this.players.values()) {
      const o: number[][] = [];
      for (const [id, v] of views) if (id !== p.id && canSee(p.id, id)) o.push(v);
      out.set(p.id, { t: 'snap', k: this.tickCount, a: p.lastProcessed, me: encodeFull(p.state), o, r: round, g: x.gadget?.(p.id) ?? [], d: x.decoys ?? [] });
    }
    for (const p of this.players.values()) p.evAccum = 0;
    return out;
  }

  dispose(): void {
    this.phys.dispose();
    this.players.clear();
  }
}
