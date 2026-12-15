import { initRapier, ROUND, TICK_RATE, BTN, DEFAULT_MAP_ID, getMap } from '@4dtag/shared';
import { GameSim } from '../src/GameSim';
import { Round, pickTagger } from '../src/Round';

let fails = 0;
const ok = (n: string, c: boolean, i = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${i ? '  ' + i : ''}`); if (!c) fails++; };

const map = getMap(DEFAULT_MAP_ID)!;
const prison = map.prison;

function setup(n = 3, secs = 30) {
  const sim = new GameSim(DEFAULT_MAP_ID);
  const ids = Array.from({ length: n }, (_, i) => i + 1);
  ids.forEach((id, i) => sim.addPlayer(id, i));
  const notices: string[] = [];
  const round = new Round(sim, ids, ids[0]!, secs, { name: (id) => `P${id}`, notice: (m) => notices.push(m) });
  const seq = new Map<number, number>();
  const step = (inputs: Record<number, [number, number, number, number, number]> = {}) => {
    for (const id of ids) {
      const i = inputs[id] ?? [0, 0, 0, 0, 0];           // moveX, moveZ, yaw, pitch, buttons
      const q = seq.get(id) ?? 0; seq.set(id, q + 1);
      sim.pushInputs(id, [[q, i[0], i[1], i[2], i[3], i[4]]]);
    }
    sim.tick(); round.tick();
  };
  const run = (ticks: number, inputs: Record<number, [number, number, number, number, number]> = {}) => { for (let i = 0; i < ticks; i++) step(inputs); };
  const startActive = () => { run(ROUND.countdownSeconds * TICK_RATE + 1); };
  const put = (id: number, x: number, y: number, z: number) => sim.teleport(id, { x, y, z });
  const info = (id: number) => round.info().players.find((p) => p.id === id)!;
  return { sim, round, ids, notices, step, run, startActive, put, info };
}

(async () => {
  await initRapier();

  // ---- tagger selection ----
  ok('pickTagger never repeats the last tagger', [0, 0.3, 0.6, 0.99].every((r) => pickTagger([1, 2, 3], 2, () => r) !== 2));
  ok('pickTagger with 2 players alternates', pickTagger([1, 2], 1, () => 0) === 2 && pickTagger([1, 2], 2, () => 0.99) === 1);
  ok('pickTagger with one player returns it', pickTagger([7], 7) === 7);

  // ---- countdown ----
  {
    const t = setup();
    ok('round starts in countdown', t.round.phase === 'countdown');
    ok('tagger starts at the tagger spawn', Math.hypot(t.sim.stateOf(1)!.pos.x - map.taggerSpawn.x, t.sim.stateOf(1)!.pos.z - map.taggerSpawn.z) < 0.01);
    t.run(20);
    const p0 = { ...t.sim.stateOf(2)!.pos };
    t.run(60, { 2: [0, 1, 0.7, 0, BTN.SPRINT | BTN.JUMP] });
    const p1 = t.sim.stateOf(2)!.pos;
    ok('countdown: movement and jump ignored', Math.hypot(p1.x - p0.x, p1.z - p0.z) < 0.02 && Math.abs(p1.y - p0.y) < 0.02, `moved ${Math.hypot(p1.x - p0.x, p1.z - p0.z).toFixed(3)}`);
    ok('countdown: look direction still applies', Math.abs(t.sim.stateOf(2)!.yaw - 0.7) < 1e-3);
    t.run(ROUND.countdownSeconds * TICK_RATE);
    ok('countdown ends -> active', t.round.phase === 'active');
    const q0 = { ...t.sim.stateOf(2)!.pos };
    t.run(60, { 2: [0, 1, 0.7, 0, 0] });
    const q1 = t.sim.stateOf(2)!.pos;
    ok('active: players can move', Math.hypot(q1.x - q0.x, q1.z - q0.z) > 3);
    ok('GO notice sent', t.notices.includes('GO!'));
    t.sim.dispose();
  }

  // ---- capture ----
  {
    const t = setup();
    t.startActive();
    t.put(1, 0, 0.1, 0); t.put(2, 3, 0.1, 0); t.put(3, 20, 0.1, 20);
    t.run(30);
    ok('runner outside capture radius is not caught', !t.info(2).caught);
    t.put(2, 1.0, 0.1, 0); t.step();
    ok('runner within radius is caught', t.info(2).caught);
    const p = t.sim.stateOf(2)!.pos;
    ok('caught runner is inside the prison cage', Math.abs(p.x - 40) < 3 && Math.abs(p.z - 40) < 3, `(${p.x.toFixed(1)}, ${p.z.toFixed(1)})`);
    ok('tagger credited, runner counted', t.info(1).captures === 1 && t.info(2).timesCaught === 1);
    ok('capture notice sent', t.notices.some((m) => m.includes('P2 was caught by P1')));
    ok('other runner still free, round continues', !t.info(3).caught && t.round.phase === 'active');
    // vertical separation prevents a tag
    t.put(3, 1.0, 6, 0); t.put(1, 0, 0.1, 0); t.step();
    ok('runner 6 m above the tagger is not caught', !t.info(3).caught);
    t.sim.dispose();
  }

  // ---- rescue ----
  {
    const t = setup();
    t.startActive();
    t.put(1, -40, 0.1, -40);                      // tagger far away
    t.put(2, prison.cells[0]!.x, 0.1, prison.cells[0]!.z);
    t.put(3, 30, 0.1, 30);
    // tag runner 2 properly
    t.put(1, 0, 0.1, 0); t.put(2, 1, 0.1, 0); t.step(); t.put(1, -40, 0.1, -40);
    ok('setup: runner 2 caught', t.info(2).caught);
    t.put(3, prison.switchPos.x, 0.1, prison.switchPos.z);
    t.run(Math.floor(ROUND.rescueSeconds * TICK_RATE * 0.5));
    ok('half-way: still imprisoned, progress shows', t.info(2).caught && t.round.snapField()[2]! > 0.3 && t.round.snapField()[2]! < 0.7, `progress ${t.round.snapField()[2]}`);
    t.put(3, 0, 0.1, 0); t.run(120);
    ok('leaving the switch decays progress to zero', t.round.snapField()[2] === 0 && t.info(2).caught);
    t.put(3, prison.switchPos.x, 0.1, prison.switchPos.z);
    t.run(Math.ceil(ROUND.rescueSeconds * TICK_RATE) + 2);
    ok('standing on the switch 2 s frees the prisoner', !t.info(2).caught && t.info(3).rescues === 1);
    const p = t.sim.stateOf(2)!.pos;
    ok('freed runner appears at the release point, outside the cage', Math.hypot(p.x - prison.releasePos.x, p.z - prison.releasePos.z) < 2.5 && p.z < 37, `(${p.x.toFixed(1)}, ${p.z.toFixed(1)})`);
    ok('rescue notice sent', t.notices.some((m) => m.includes('P3 freed P2')));
    // grace period: tagger right on top of freed runner cannot tag it
    t.put(1, p.x + 0.3, 0.1, p.z); t.run(30);
    ok('freed runner is immune during the grace period', !t.info(2).caught);
    t.put(1, p.x + 0.3, 0.1, p.z);
    t.put(2, p.x, 0.1, p.z);
    t.run(ROUND.releaseGraceSeconds * TICK_RATE);
    ok('...but can be tagged again afterwards', t.info(2).caught);
    t.sim.dispose();
  }

  // ---- the tagger cannot rescue; prisoners cannot rescue ----
  {
    const t = setup();
    t.startActive();
    t.put(1, 0, 0.1, 0); t.put(2, 1, 0.1, 0); t.put(3, 30, 0.1, -30); t.step();
    t.put(1, prison.switchPos.x, 0.1, prison.switchPos.z);
    t.run(ROUND.rescueSeconds * TICK_RATE + 30);
    ok('tagger standing on the switch frees nobody', t.info(2).caught);
    t.sim.dispose();
  }

  // ---- win: all caught ----
  {
    const t = setup(3);
    t.startActive();
    t.put(1, 0, 0.1, 0); t.put(2, 1, 0.1, 0); t.put(3, 30, 0.1, 30); t.step();
    t.put(1, 0, 0.1, 0); t.put(3, 1, 0.1, 0); t.step();
    ok('all runners caught -> tagger wins', t.round.phase === 'over' && t.round.winner === 'tagger');
    ok('round over is flagged for broadcast', t.round.dirty);
    ok('captures recorded', t.info(1).captures === 2);
    t.sim.dispose();
  }

  // ---- win: timer ----
  {
    const t = setup(3, 30);
    t.startActive();
    t.run(29 * TICK_RATE);
    ok('before the timer: still active', t.round.phase === 'active');
    ok('snapshot clock counts down', t.round.snapField()[1]! <= 2 && t.round.snapField()[1]! > 0, `left ${t.round.snapField()[1]}`);
    t.run(2 * TICK_RATE);
    ok('timer expires -> runners win', t.round.phase === 'over' && t.round.winner === 'runners');
    ok('survivors credited the full round', t.info(2).survived === 30 && t.info(3).survived === 30, `${t.info(2).survived}`);
    const before = t.round.info().players.map((p) => p.captures).join();
    t.put(1, 0, 0.1, 0); t.put(2, 0.5, 0.1, 0); t.run(10);
    ok('no captures after the round is over', t.round.info().players.map((p) => p.captures).join() === before && !t.info(2).caught);
    t.sim.dispose();
  }

  // ---- stats: survival time of a caught runner ----
  {
    const t = setup(3, 60);
    t.startActive();
    t.run(10 * TICK_RATE);
    t.put(1, 0, 0.1, 0); t.put(2, 1, 0.1, 0); t.step();
    t.run(5 * TICK_RATE);
    const s = t.info(2).survived;
    ok('caught runner survived ~10 s', s >= 9.9 && s <= 10.3, `survived ${s}`);
    t.sim.dispose();
  }

  // ---- leaving ----
  {
    const t = setup(3);
    t.startActive();
    t.sim.removePlayer(1); t.round.removePlayer(1);
    ok('tagger leaves -> runners win', t.round.phase === 'over' && t.round.winner === 'runners' && t.round.reason.includes('tagger left'));
    t.sim.dispose();
    const u = setup(3);
    u.startActive();
    u.put(1, 0, 0.1, 0); u.put(2, 1, 0.1, 0); u.put(3, 30, 0.1, 30); u.step();
    u.sim.removePlayer(3); u.round.removePlayer(3);
    ok('last free runner leaves -> tagger wins', u.round.phase === 'over' && u.round.winner === 'tagger');
    u.sim.dispose();
    const v = setup(3);
    v.startActive();
    v.sim.removePlayer(2); v.round.removePlayer(2);
    ok('a runner leaving does not end the round while others remain', v.round.phase === 'active');
    v.sim.dispose();
    const w = setup(2);
    w.sim.removePlayer(1); w.round.removePlayer(1);   // tagger leaves during countdown
    ok('tagger leaves during countdown -> round over', w.round.phase === 'over');
    w.sim.dispose();
  }

  // ---- three strikes: elimination + spectator visibility ----
  {
    const t = setup(4, 120);
    t.startActive();
    const tagRunner2 = () => { t.put(1, 0, 0.1, 0); t.put(2, 1, 0.1, 0); t.put(3, 30, 0.1, 30); t.put(4, -30, 0.1, 30); t.step(); t.put(1, -40, 0.1, -40); };
    const rescue = () => { t.put(3, prison.switchPos.x, 0.1, prison.switchPos.z); t.run(ROUND.rescueSeconds * TICK_RATE + 3); t.put(3, 30, 0.1, 30); t.run(ROUND.releaseGraceSeconds * TICK_RATE + 5); };
    tagRunner2(); ok('strike 1: imprisoned, still in the game', t.info(2).caught && !t.info(2).eliminated && t.info(2).timesCaught === 1);
    ok('strike 1 notice mentions remaining lives', t.notices.some((m) => m.includes('P2 was caught') && m.includes('2 lives')));
    rescue(); ok('freed after strike 1', !t.info(2).caught);
    tagRunner2(); ok('strike 2: imprisoned again', t.info(2).caught && t.info(2).timesCaught === 2 && !t.info(2).eliminated);
    ok('strike 2 notice says 1 life left', t.notices.some((m) => m.includes('1 life left')));
    rescue(); ok('freed after strike 2', !t.info(2).caught);
    tagRunner2();
    ok('strike 3: eliminated, NOT in prison', t.info(2).eliminated && !t.info(2).caught && t.info(2).timesCaught === 3);
    ok('elimination announced', t.notices.some((m) => m.includes('P2') && m.includes('eliminated')));
    ok('round continues while other runners are free', t.round.phase === 'active');
    // visibility
    ok('spectator cannot see the tagger', !t.round.canSee(2, 1));
    ok('spectator can still see the other runners', t.round.canSee(2, 3) && t.round.canSee(2, 4));
    ok('nobody can see the eliminated player', !t.round.canSee(1, 2) && !t.round.canSee(3, 2) && !t.round.canSee(4, 2));
    ok('live players still see each other', t.round.canSee(3, 1) && t.round.canSee(1, 3) && t.round.canSee(3, 4));
    const snaps = t.sim.snapshots(t.round.snapField(), { canSee: (v, x) => t.round.canSee(v, x) });
    const idsIn = (viewer: number) => snaps.get(viewer)!.t === 'snap' ? (snaps.get(viewer) as { o: number[][] }).o.length : -1;
    ok('snapshot for the spectator carries 2 others (no tagger)', idsIn(2) === 2, `o=${idsIn(2)}`);
    ok('snapshot for a live runner omits the eliminated player', idsIn(3) === 2, `o=${idsIn(3)}`);
    ok('snapshot for the tagger omits the eliminated player', idsIn(1) === 2, `o=${idsIn(1)}`);
    // an eliminated player is untouchable and cannot rescue / be rescued
    t.put(1, 0, 0.1, 0); t.put(2, 0.5, 0.1, 0); t.put(3, 30, 0.1, 30); t.put(4, -30, 0.1, 30); t.run(10);
    ok('eliminated player is not captured again', t.info(2).timesCaught === 3);
    t.put(2, prison.switchPos.x, 0.1, prison.switchPos.z); t.put(1, -40, 0.1, -40); t.run(ROUND.rescueSeconds * TICK_RATE + 10);
    ok('eliminated player does not move (frozen)', Math.abs(t.sim.stateOf(2)!.pos.x - prison.switchPos.x) < 0.5);
    // the spectator ignores movement input
    const before = { ...t.sim.stateOf(2)!.pos };
    t.run(60, { 2: [0, 1, 0, 0, BTN.SPRINT] });
    const after = t.sim.stateOf(2)!.pos;
    ok('spectator input cannot move the body', Math.hypot(after.x - before.x, after.z - before.z) < 0.05);
    // catching the remaining runners ends it even though one is eliminated
    t.put(1, 0, 0.1, 0); t.put(3, 1, 0.1, 0); t.put(4, 30, 0.1, 30); t.step();
    t.put(1, 0, 0.1, 0); t.put(4, 1, 0.1, 0); t.step();
    ok('tagger wins once every non-eliminated runner is caught', t.round.phase === 'over' && t.round.winner === 'tagger');
    ok('results record the elimination', t.info(2).eliminated && t.info(2).timesCaught === 3);
    t.sim.dispose();
  }

  {
    // maxCaptures=1: the only runner is eliminated at once, which ends the round
    const sim = new GameSim(DEFAULT_MAP_ID); sim.addPlayer(1, 0); sim.addPlayer(2, 1);
    const round = new Round(sim, [1, 2], 1, 60, { name: (i) => `P${i}`, notice: () => {} }, 0.05, 1);
    for (let i = 0; i < 10; i++) { sim.tick(); round.tick(); }
    sim.teleport(1, { x: 0, y: 0.1, z: 0 }); sim.teleport(2, { x: 1, y: 0.1, z: 0 }); sim.tick(); round.tick();
    ok('last runner eliminated -> tagger wins', round.phase === 'over' && round.winner === 'tagger' && round.info().players.find((p) => p.id === 2)!.eliminated);
    sim.dispose();
  }

  // ---- prison cannot be escaped ----
  {
    let worst = 0, escaped = 0;
    for (let seed = 1; seed <= 4; seed++) {
      const t = setup(2, 600);
      t.startActive();
      t.put(1, 0, 0.1, 0); t.put(2, 1, 0.1, 0); t.step();
      t.put(1, -50, 0.1, -50);
      let r = seed * 7919;
      const rnd = () => { r = (r * 1103515245 + 12345) & 0x7fffffff; return r / 0x7fffffff; };
      let yaw = 0, btn = 0, mx = 0, mz = 0;
      for (let k = 0; k < 60 * 40; k++) {
        if (k % 20 === 0) { yaw = (rnd() * 2 - 1) * 3.14; mx = Math.round(rnd() * 2 - 1); mz = 1; btn = (rnd() < 0.7 ? BTN.JUMP : 0) | (rnd() < 0.5 ? BTN.SPRINT : 0) | (rnd() < 0.3 ? BTN.HOOK : 0) | (rnd() < 0.2 ? BTN.CROUCH : 0); }
        t.put(1, -50, 0.1, -50);
        t.step({ 2: [mx, mz, yaw, (rnd() - 0.5) * 2, btn] });
        const p = t.sim.stateOf(2)!.pos;
        worst = Math.max(worst, Math.abs(p.x - 40), Math.abs(p.z - 40));
        if (Math.abs(p.x - 40) > 3.3 || Math.abs(p.z - 40) > 3.3 || p.y > 4.2) escaped++;
      }
      t.sim.dispose();
    }
    ok('prisoner never leaves the cage (4 fuzz seeds x 40 s)', escaped === 0, `worst offset ${worst.toFixed(2)} m, escapes ${escaped}`);
  }

  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
