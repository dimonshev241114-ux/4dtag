import { ROUND, ROUND_PHASES, TICK_RATE, type RoundInfo, type RoundPhase } from '@4dtag/shared';
import type { GameSim } from './GameSim';

interface RP {
  id: number; role: 'tagger' | 'runner'; caught: boolean; eliminated: boolean;
  captures: number; timesCaught: number; rescues: number; survivedTicks: number;
  immuneTicks: number; cell: number;
}

export interface RoundHooks { name(id: number): string; notice(msg: string): void }

/** Pick the tagger: random, but never the previous tagger when someone else is available (so rematches rotate). */
export function pickTagger(ids: number[], last: number | null, rng: () => number = Math.random): number {
  const pool = ids.length > 1 ? ids.filter((i) => i !== last) : ids;
  return pool[Math.min(pool.length - 1, Math.floor(rng() * pool.length))]!;
}

/**
 * The rules of one tag round on top of a GameSim. All decisions (who is caught, who is rescued, who wins) are made here,
 * from the authoritative positions. Clients only ever display the result.
 *   countdown -> (everyone frozen, can look around) -> active -> over
 */
export class Round {
  phase: RoundPhase = 'countdown';
  winner: 'tagger' | 'runners' | null = null;
  reason = '';
  /** set whenever the public RoundInfo changed and should be re-broadcast */
  dirty = true;
  private ticksLeft: number;
  private rescueTicks = 0;
  private players = new Map<number, RP>();
  private nextCell = 0;
  private activeTicks = 0;
  /** current world dimension (flips on the map's shift schedule) */
  dimension: 0 | 1 = 0;

  constructor(private sim: GameSim, ids: number[], readonly taggerId: number, private roundSeconds: number, private hooks: RoundHooks, countdownSeconds: number = ROUND.countdownSeconds, private maxCaptures = 3) {
    this.ticksLeft = Math.max(1, Math.round(countdownSeconds * TICK_RATE));
    for (const id of ids) {
      this.players.set(id, {
        id, role: id === taggerId ? 'tagger' : 'runner', caught: false, eliminated: false,
        captures: 0, timesCaught: 0, rescues: 0, survivedTicks: 0, immuneTicks: 0, cell: -1,
      });
      sim.setFrozen(id, true);
    }
    sim.teleport(taggerId, sim.map.taggerSpawn);
  }

  private runners(): RP[] { return [...this.players.values()].filter((p) => p.role === 'runner'); }

  tick(): void {
    if (this.phase === 'countdown') {
      if (--this.ticksLeft <= 0) {
        this.phase = 'active'; this.ticksLeft = this.roundSeconds * TICK_RATE; this.dirty = true;
        for (const id of this.players.keys()) this.sim.setFrozen(id, false);
        this.hooks.notice('GO!');
      }
      return;
    }
    if (this.phase !== 'active') return;
    this.activeTicks++;
    const shift = this.sim.map.shift;
    if (shift && this.activeTicks % Math.round(shift.interval * TICK_RATE) === 0) {
      this.dimension = this.dimension === 0 ? 1 : 0;
      this.sim.setDimension(this.dimension);
      this.hooks.notice('DIMENSION SHIFT!');
    }
    for (const p of this.players.values()) if (p.immuneTicks > 0) p.immuneTicks--;
    for (const r of this.runners()) if (!r.caught && !r.eliminated) r.survivedTicks++;
    this.capture();
    this.rescue();
    if (this.phase === 'active' && --this.ticksLeft <= 0) this.end('runners', 'Time ran out — the runners escaped!');
  }

  private capture(): void {
    const t = this.sim.stateOf(this.taggerId);
    if (!t) return;
    for (const r of this.runners()) {
      if (r.caught || r.eliminated || r.immuneTicks > 0) continue;
      const s = this.sim.stateOf(r.id);
      if (!s) continue;
      if (Math.hypot(s.pos.x - t.pos.x, s.pos.z - t.pos.z) <= ROUND.captureRadius && Math.abs(s.pos.y - t.pos.y) <= ROUND.captureDy) {
        r.timesCaught++;
        this.players.get(this.taggerId)!.captures++;
        this.dirty = true;
        if (r.timesCaught >= this.maxCaptures) {
          // out of the round: becomes a spectator (frozen, invisible to others, cannot see the tagger)
          r.eliminated = true; r.caught = false; r.cell = -1;
          this.sim.setFrozen(r.id, true);
          this.hooks.notice(`${this.hooks.name(r.id)} was caught by ${this.hooks.name(this.taggerId)} ${r.timesCaught} times and is eliminated!`);
        } else {
          r.caught = true; r.cell = this.nextCell++ % this.sim.map.prison.cells.length;
          this.sim.teleport(r.id, this.sim.map.prison.cells[r.cell]!);
          this.hooks.notice(`${this.hooks.name(r.id)} was caught by ${this.hooks.name(this.taggerId)}! (${this.maxCaptures - r.timesCaught} ${this.maxCaptures - r.timesCaught === 1 ? 'life' : 'lives'} left)`);
        }
      }
    }
    this.checkAllCaught();
  }

  private checkAllCaught(): void {
    if (this.phase !== 'active') return;
    const rs = this.runners();
    if (rs.length > 0 && rs.every((r) => r.caught || r.eliminated)) this.end('tagger', 'Every runner was caught!');
  }

  private rescue(): void {
    if (this.phase !== 'active') return;
    const prisoners = this.runners().filter((r) => r.caught);
    if (prisoners.length === 0) { this.rescueTicks = 0; return; }
    const sw = this.sim.map.prison.switchPos;
    let rescuer: RP | null = null;
    for (const r of this.runners()) {
      if (r.caught || r.eliminated) continue;
      const s = this.sim.stateOf(r.id);
      if (s && Math.hypot(s.pos.x - sw.x, s.pos.z - sw.z) <= ROUND.rescueRadius && Math.abs(s.pos.y - sw.y) <= ROUND.rescueDy) { rescuer = r; break; }
    }
    if (!rescuer) { this.rescueTicks = Math.max(0, this.rescueTicks - 2); return; }
    if (++this.rescueTicks < ROUND.rescueSeconds * TICK_RATE) return;
    const who: RP = rescuer;
    // the cell opens: everyone inside is released next to the switch, briefly immune
    this.rescueTicks = 0;
    const rp = this.sim.map.prison.releasePos;
    prisoners.forEach((p, i) => {
      const a = (i / prisoners.length) * Math.PI * 2;
      p.caught = false; p.cell = -1; p.immuneTicks = ROUND.releaseGraceSeconds * TICK_RATE;
      this.sim.teleport(p.id, { x: rp.x + Math.cos(a) * 1.4, y: rp.y, z: rp.z + Math.sin(a) * 1.4 });
    });
    who.rescues += prisoners.length;
    this.dirty = true;
    this.hooks.notice(`${this.hooks.name(who.id)} freed ${prisoners.length === 1 ? this.hooks.name(prisoners[0]!.id) : `${prisoners.length} runners`}!`);
  }

  private end(winner: 'tagger' | 'runners', reason: string): void {
    if (this.phase === 'over') return;
    this.phase = 'over'; this.winner = winner; this.reason = reason; this.ticksLeft = 0; this.dirty = true;
    for (const [id, p] of this.players) this.sim.setFrozen(id, p.eliminated);
  }

  /** A player left the match. May end the round. */
  removePlayer(id: number): void {
    const p = this.players.get(id);
    if (!p) return;
    this.players.delete(id);
    if (this.phase === 'over') { this.dirty = true; return; }
    this.dirty = true;
    if (id === this.taggerId) { this.end('runners', 'The tagger left the game.'); return; }
    if (this.runners().length === 0) { this.end('tagger', 'All runners left the game.'); return; }
    this.checkAllCaught();
  }

  info(): RoundInfo {
    const total = this.roundSeconds * TICK_RATE;
    return {
      phase: this.phase, taggerId: this.taggerId, winner: this.winner, reason: this.reason, roundSeconds: this.roundSeconds, maxCaptures: this.maxCaptures,
      players: [...this.players.values()].map((p) => ({
        id: p.id, role: p.role, caught: p.caught, eliminated: p.eliminated, captures: p.captures, timesCaught: p.timesCaught, rescues: p.rescues,
        // a runner who is still free when the round ends survived the whole round
        survived: p.role === 'runner' ? Math.round((this.phase === 'over' && !p.caught && !p.eliminated && this.winner === 'runners' ? total : p.survivedTicks) / TICK_RATE * 10) / 10 : 0,
      })),
    };
  }

  /**
   * Who may see whom in snapshots. Eliminated players are out of the world (nobody sees them) and, as spectators, are
   * never sent the tagger's position - otherwise they could relay it to their teammates.
   */
  canSee(viewer: number, target: number): boolean {
    const t = this.players.get(target), v = this.players.get(viewer);
    if (!t || !v) return false;
    if (t.eliminated) return false;
    if (v.eliminated && t.role === 'tagger') return false;
    return true;
  }

  roleOf(id: number): 'tagger' | 'runner' | null { return this.players.get(id)?.role ?? null; }
  /** gadgets may only be used by live participants while the round is running */
  canAct(id: number): boolean {
    const p = this.players.get(id);
    return this.phase === 'active' && !!p && !p.caught && !p.eliminated;
  }
  isCaught(id: number): boolean { return !!this.players.get(id)?.caught; }

  /** Seconds until the next dimension shift, or -1 if the map has none / the round is not running. */
  shiftIn(): number {
    const shift = this.sim.map.shift;
    if (!shift || this.phase !== 'active') return -1;
    const iv = Math.round(shift.interval * TICK_RATE);
    return Math.round((iv - (this.activeTicks % iv)) / TICK_RATE * 10) / 10;
  }

  /** Per-snapshot clock: [phase index, seconds left in phase, rescue progress 0..1, dimension, seconds to next shift (-1 = none)] */
  snapField(): number[] {
    return [ROUND_PHASES.indexOf(this.phase), Math.round(this.ticksLeft / TICK_RATE * 10) / 10, Math.round(Math.min(1, this.rescueTicks / (ROUND.rescueSeconds * TICK_RATE)) * 100) / 100, this.dimension, this.shiftIn()];
  }
}
