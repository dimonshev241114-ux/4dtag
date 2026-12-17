import { initRapier, DEFAULT_MAP_ID, TICK_RATE, VF, GADGET_TUNING as T, UNLOCK_HASH, type ClassId, type ServerMsg } from '@4dtag/shared';
import { GameSim } from '../src/GameSim';
import { Round } from '../src/Round';
import { GadgetSystem } from '../src/Gadgets';
import { Room } from '../src/Room';
import { Session } from '../src/Session';
import { checkUnlock } from '../src/GameServer';
import { parseClientMsg } from '../src/validate';
import { createHash } from 'node:crypto';

let fails = 0;
const ok = (n: string, c: boolean, i = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${i ? '  ' + i : ''}`); if (!c) fails++; };
const S = TICK_RATE;

function setup(cls: Record<number, ClassId>) {
  const sim = new GameSim(DEFAULT_MAP_ID);
  const ids = [1, 2, 3];
  ids.forEach((id, i) => sim.addPlayer(id, i));
  const round = new Round(sim, ids, 1, 600, { name: (i) => `P${i}`, notice: () => {} }, 0.05);
  const fx: ServerMsg[] = [];
  const gad = new GadgetSystem(sim, round, (m) => fx.push(m), new Map(Object.entries(cls).map(([k, v]) => [Number(k), v])));
  const run = (k: number) => { for (let i = 0; i < k; i++) { sim.tick(); round.tick(); gad.tick(); } };
  run(10);
  return { sim, round, gad, run, put: (id: number, x: number, y: number, z: number) => sim.teleport(id, { x, y, z }) };
}

(async () => {
  await initRapier();

  // ---- the code ----
  ok('the unlock code is accepted', checkUnlock('Timur_Murka'));
  ok('wrong / differently-cased codes are rejected', !checkUnlock('timur_murka') && !checkUnlock('Timur_Murka ') && !checkUnlock('') && !checkUnlock('x'));
  ok('the code is not stored in plain text (only its hash)', createHash('sha256').update('Timur_Murka').digest('hex') === UNLOCK_HASH && !JSON.stringify(UNLOCK_HASH).includes('Murka'));
  const um = parseClientMsg(JSON.stringify({ t: 'unlock', code: 'abc' }));
  ok("'unlock' message parses; oversized / empty codes are rejected", um.ok && !parseClientMsg(JSON.stringify({ t: 'unlock', code: '' })).ok && !parseClientMsg(JSON.stringify({ t: 'unlock', code: 'x'.repeat(100) })).ok);

  // ---- the gadget ----
  {
    const t = setup({ 1: 'hunter', 2: 'phantom', 3: 'scout' });
    t.put(1, 0, 0.1, 0); t.put(2, 0, 0.1, 20); t.put(3, 30, 0.1, 30);
    ok('Phantom can use 4D Shift', t.gad.use(2, 'phase').ok);
    ok('Scout cannot (not in loadout)', !t.gad.use(3, 'phase').ok);
    ok('the tagger cannot', !t.gad.use(1, 'phase').ok);
    t.run(2);
    ok('a Phantom in 4D Shift is invisible (flag) to remote rendering', !!(t.gad.flags(2) & VF.INVIS));
    ok('hidden from the tagger 20 m away -> absent from snapshots (so also from the minimap)', !t.gad.canSee(1, 2));
    t.put(1, 0, 0.1, 18.8);
    ok('still shimmers when someone is within 1.5 m', t.gad.canSee(1, 2));
    t.put(1, 0, 0.1, 17.0);
    ok('but not at 3 m (plain invisibility would show them here)', !t.gad.canSee(1, 2));
    ok('movement is slowed to 85%', Math.abs(t.sim.stateOf(2)!.speedMul - T.phase.speedMul) < 1e-9, String(t.sim.stateOf(2)!.speedMul));
    ok('status shows 10 s active and a 30 s cooldown', Math.abs(t.gad.status(2)[9 * 3 + 1]! - 10) < 0.3 && t.gad.status(2)[9 * 3]! > 29, JSON.stringify(t.gad.status(2).slice(27, 30)));
    t.run(Math.round(S * 10.3));
    ok('it ends after 10 s: visible again, normal speed', t.gad.canSee(1, 2) && t.sim.stateOf(2)!.speedMul === 1);
    ok('cooldown prevents an immediate reuse', !t.gad.use(2, 'phase').ok);
    t.run(Math.round(S * 20));
    ok('usable again after the cooldown', t.gad.use(2, 'phase').ok);
  }
  // EMP cancels it
  {
    const t = setup({ 1: 'breacher', 2: 'phantom', 3: 'scout' });
    t.put(1, 0, 0.1, 0); t.put(2, 0, 0.1, 5); t.put(3, 30, 0.1, 30);
    t.gad.use(2, 'phase'); t.run(2);
    t.gad.spawnLanded(1, 'emp', 0, 1, 3, 1); t.run(2);
    ok('EMP cancels 4D Shift', !(t.gad.flags(2) & VF.INVIS));
  }

  // ---- the class is gated by the code (real Room logic) ----
  {
    const mk = (id: number, unlocked: boolean, runnerCls: ClassId) => {
      const s = new Session(id, 't' + id, 'P' + id);
      s.ws = { readyState: 1, send() {}, close() {} } as never;
      s.classes = { runner: runnerCls, tagger: 'hunter' }; s.unlocked = unlocked; return s;
    };
    for (const [unlocked, expectPhase] of [[false, false], [true, true]] as const) {
      const room = new Room('ABCDE', false, () => {});
      const host = mk(1, unlocked, 'phantom'), guest = mk(2, unlocked, 'phantom');
      room.join(host); room.join(guest); host.ready = guest.ready = true;
      const e = room.start(host);
      const runnerId = room.round!.taggerId === 1 ? 2 : 1;
      const ld = room.gadgets!.peek(runnerId)!.loadout!;
      ok(`Phantom ${unlocked ? 'with' : 'without'} the code -> ${expectPhase ? 'granted' : 'falls back to Scout'}`, e === null && ld.has('phase') === expectPhase, [...ld].join());
      room.destroy();
    }
  }

  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})();
