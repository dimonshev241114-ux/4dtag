process.env.LOG = '0'; process.env.COUNTDOWN_S = '0.3'; process.env.GRACE_MS = '700'; process.env.HELLO_TIMEOUT_MS = '600';
import WebSocket from 'ws';
import { PROTOCOL_VERSION, BTN, GADGET_ORDER, type ServerMsg, type RoomInfo } from '@4dtag/shared';
const { startServer } = await import('../src/index');

let fails = 0;
const ok = (name: string, cond: boolean, info = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${info ? '  ' + info : ''}`); if (!cond) fails++; };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const srv = await startServer(0, '127.0.0.1');
const URL = `ws://127.0.0.1:${srv.port}/ws`;

class C {
  ws!: WebSocket; msgs: ServerMsg[] = []; id = 0; token = ''; room: RoomInfo | null = null; closed: { code: number } | null = null;
  snaps: Extract<ServerMsg, { t: 'snap' }>[] = [];
  private waiters: { pred: (m: ServerMsg) => boolean; res: (m: ServerMsg) => void }[] = [];
  static async connect(name = 'Tester', token?: string, hello = true): Promise<C> {
    const c = new C(); c.ws = new WebSocket(URL);
    c.ws.on('message', (d) => { const m = JSON.parse(d.toString()) as ServerMsg; c.onMsg(m); });
    c.ws.on('close', (code) => { c.closed = { code }; });
    await new Promise<void>((res, rej) => { c.ws.once('open', () => res()); c.ws.once('error', rej); });
    if (hello) { c.send({ t: 'hello', v: PROTOCOL_VERSION, name, token }); const w = (await c.wait((m) => m.t === 'welcome')) as Extract<ServerMsg, { t: 'welcome' }>; c.id = w.id; c.token = w.token; }
    return c;
  }
  private onMsg(m: ServerMsg) {
    if (m.t === 'room') this.room = m.room;
    if (m.t === 'snap') this.snaps.push(m); else this.msgs.push(m);
    for (const w of [...this.waiters]) if (w.pred(m)) { this.waiters.splice(this.waiters.indexOf(w), 1); w.res(m); }
  }
  send(m: unknown) { this.ws.send(JSON.stringify(m)); }
  wait(pred: (m: ServerMsg) => boolean, ms = 2500): Promise<ServerMsg> {
    const have = this.msgs.find(pred); if (have) { this.msgs.splice(this.msgs.indexOf(have), 1); return Promise.resolve(have); }
    return new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error('timeout waiting for message')), ms);
      this.waiters.push({ pred, res: (m) => { clearTimeout(t); const i = this.msgs.indexOf(m); if (i >= 0) this.msgs.splice(i, 1); res(m); } });
    });
  }
  async expectError(code: string, ms = 1500): Promise<boolean> { try { await this.wait((m) => m.t === 'error' && m.code === code, ms); return true; } catch { return false; } }
  async roomWhere(pred: (r: RoomInfo) => boolean, ms = 2500): Promise<RoomInfo> { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (this.room && pred(this.room)) return this.room; await sleep(10); } throw new Error('room condition timeout'); }
  async create(): Promise<string> { this.send({ t: 'create' }); return (await this.roomWhere(() => true)).code; }
  async join(code: string) { this.send({ t: 'join', code }); await this.roomWhere((r) => r.code === code.toUpperCase()); }
  async closedWithin(ms: number) { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (this.closed) return this.closed; await sleep(10); } return null; }
  close() { try { this.ws.close(); } catch { /* */ } }
}
const wireCmd = (seq: number, mz = 1, yaw = 0, buttons = 0) => [seq, 0, mz, yaw, 0, buttons];
const lastSnap = (c: C) => c.snaps[c.snaps.length - 1]!;
async function startMatch(n: number, names = ['A', 'B', 'C', 'D']): Promise<{ cs: C[]; code: string }> {
  const cs = await Promise.all(Array.from({ length: n }, (_, i) => C.connect(names[i])));
  const code = await cs[0]!.create();
  for (let i = 1; i < n; i++) await cs[i]!.join(code);
  for (const c of cs) { c.send({ t: 'class', cls: { runner: 'ghost', tagger: 'hunter' } }); c.send({ t: 'ready', ready: true }); }
  await cs[0]!.roomWhere((r) => r.players.every((p) => p.ready));
  cs[0]!.send({ t: 'start' });
  await Promise.all(cs.map((c) => c.wait((m) => m.t === 'match')));
  return { cs, code };
}

// ============ connection & hello ============
{ const c = await C.connect('Alice');
  ok('hello -> welcome with id and token', c.id > 0 && c.token.length >= 20);
  c.close();
  const bad = await C.connect('x', undefined, false); bad.send({ t: 'hello', v: 999, name: 'x' });
  const cl = await bad.closedWithin(1000); ok('wrong protocol version is refused and closed', !!cl && cl.code === 4003, `code=${cl?.code}`);
  const silent = await C.connect('x', undefined, false); const cl2 = await silent.closedWithin(1500);
  ok('socket that never says hello is closed', !!cl2 && cl2.code === 4002, `code=${cl2?.code}`);
  const wrongFirst = await C.connect('x', undefined, false); wrongFirst.send({ t: 'create' });
  const cl3 = await wrongFirst.closedWithin(1000); ok('first message must be hello', !!cl3);
  const xss = await C.connect('<script>alert(1)</script>');
  const code = await xss.create(); ok('names are sanitised (no markup characters)', !/[<>()/]/.test(xss.room!.players[0]!.name) && xss.room!.players[0]!.name.length > 0, xss.room!.players[0]!.name);
  xss.close(); void code; }

// ============ rooms ============
{ const a = await C.connect('Host'); const code = await a.create();
  ok('room code is 5 chars from the unambiguous alphabet', /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{5}$/.test(code), code);
  ok('creator is host, room is private, in lobby', a.room!.hostId === a.id && !a.room!.isPublic && a.room!.phase === 'lobby');
  const b = await C.connect('Guest'); await b.join(code.toLowerCase());
  ok('join works with lower-case code and lists both players', b.room!.players.length === 2 && b.room!.players.map((p) => p.name).sort().join() === 'Guest,Host');
  const c = await C.connect('Nope'); c.send({ t: 'join', code: 'ZZZZZ' }); ok('unknown code -> room_not_found', await c.expectError('room_not_found'));
  c.send({ t: 'join', code: 'bad!' }); ok('malformed code -> bad_message', await c.expectError('bad_message'));
  c.send({ t: 'join', code }); await c.roomWhere((r) => r.code === code);
  const d = await C.connect('D'); await d.join(code);
  const e = await C.connect('E'); e.send({ t: 'join', code }); ok('5th player -> room_full', await e.expectError('room_full'));
  a.send({ t: 'create' }); ok('cannot create while already in a room', await a.expectError('already_in_room'));
  [a, b, c, d, e].forEach((x) => x.close()); await sleep(900); }

// ============ lobby rules ============
{ const a = await C.connect('Host'); const code = await a.create(); const b = await C.connect('Guest'); await b.join(code);
  a.send({ t: 'start' }); ok('start with a single not-ready player set -> not_ready', await a.expectError('not_ready'));
  b.send({ t: 'start' }); ok('non-host cannot start', await b.expectError('not_host'));
  b.send({ t: 'settings', roundSeconds: 90 }); ok('non-host cannot change settings', await b.expectError('not_host'));
  a.send({ t: 'settings', roundSeconds: 90 }); await a.roomWhere((r) => r.settings.roundSeconds === 90); ok('host changes round length (broadcast to all)', (await b.roomWhere((r) => r.settings.roundSeconds === 90)).settings.roundSeconds === 90);
  a.send({ t: 'settings', roundSeconds: 5 }); ok('round length below minimum rejected', await a.expectError('bad_message'));
  a.send({ t: 'settings', mapId: 'nonexistent' }); ok('unknown map rejected', await a.expectError('bad_message'));
  a.send({ t: 'ready', ready: true }); await a.roomWhere((r) => r.players.find((p) => p.id === a.id)!.ready);
  a.send({ t: 'start' }); ok('start needs every player ready', await a.expectError('not_ready'));
  const solo = await C.connect('Solo'); const sc = await solo.create(); solo.send({ t: 'ready', ready: true }); await solo.roomWhere((r) => r.players[0]!.ready);
  solo.send({ t: 'start' }); ok('start with 1 player -> need_players', await solo.expectError('need_players')); void sc;
  [a, b, solo].forEach((x) => x.close()); await sleep(900); }

// ============ quick play ============
{ const a = await C.connect('Q1'); a.send({ t: 'quick' }); const ra = await a.roomWhere(() => true);
  const b = await C.connect('Q2'); b.send({ t: 'quick' }); const rb = await b.roomWhere(() => true);
  ok('quick play puts two players in the same public room', ra.code === rb.code && rb.isPublic && rb.players.length === 2);
  const p = await C.connect('Priv'); const pcode = await p.create();
  const q = await C.connect('Q3'); q.send({ t: 'quick' }); const rq = await q.roomWhere(() => true);
  ok('quick play never lands in a private room', rq.code !== pcode && rq.code === ra.code);
  [a, b, p, q].forEach((x) => x.close()); await sleep(900); }

// ============ match start, snapshots, authority ============
{ const { cs, code } = await startMatch(3);
  const [a, b] = cs as [C, C, C];
  ok('all players received match start with their state', cs.every((c) => c.room!.phase === 'playing'));
  await sleep(700);
  const n = a.snaps.length; ok('snapshots stream at ~20 Hz', n >= 10 && n <= 18, `${n} snaps in ~0.7 s`);
  const s = lastSnap(a); ok('snapshot contains own full state + 2 others', s.me.length === 38 && s.o.length === 2);
  const late = await C.connect('Late'); late.send({ t: 'join', code }); ok('cannot join a match in progress', await late.expectError('room_in_progress'));
  // authority: drive A forward; position comes only from the server's simulation
  const z0 = lastSnap(a).me[2]!; let seq = 0;
  for (let i = 0; i < 60; i++) { a.send({ t: 'in', c: [wireCmd(seq++)] }); await sleep(16); }
  await sleep(150);
  const z1 = lastSnap(a).me[2]!; const ack = lastSnap(a).a;
  ok('server moves the player from validated inputs (~6 m/s forward for 1 s)', z0 - z1 > 3.5 && z0 - z1 < 8, `dz=${(z0 - z1).toFixed(2)} ack=${ack}`);
  ok('ack tracks the last processed seq', ack >= 55 && ack <= 59, `ack=${ack}`);
  const seenByB = lastSnap(b).o.find((v) => v[0] === a.id)!;
  ok('other players see the mover at the server position', Math.abs(seenByB[3]! - lastSnap(a).me[2]!) < 1.5, `B sees z=${seenByB[3]} vs A z=${lastSnap(a).me[2]}`);
  late.close(); cs.forEach((c) => c.close()); await sleep(900); }

// ============ speed-hack resistance ============
{ const { cs } = await startMatch(2); const [a] = cs as [C, C]; await sleep(100);
  const z0 = lastSnap(a).me[2]!; let seq = 0; const t0 = Date.now();
  // claim 2x real time: send 2 commands every 16 ms for 3 s
  while (Date.now() - t0 < 3000) { a.send({ t: 'in', c: [wireCmd(seq++), wireCmd(seq++)] }); await sleep(16); }
  await sleep(300);
  const dz = z0 - lastSnap(a).me[2]!; const secs = (Date.now() - t0 - 300) / 1000;
  ok('claiming 2x time does not move faster than real time', dz < 6.0 * (secs + 0.4) * 1.12, `moved ${dz.toFixed(1)} m in ${secs.toFixed(1)} s (limit ${(6.0 * (secs + 0.4) * 1.12).toFixed(1)})`);
  // burst: dump 20 s of commands at once
  const z2 = lastSnap(a).me[2]!; for (let k = 0; k < 25; k++) a.send({ t: 'in', c: Array.from({ length: 12 }, () => wireCmd(seq++)) }); await sleep(400);
  const dz2 = z2 - lastSnap(a).me[2]!;
  ok('burst of 300 queued commands (5 s) does not teleport the player', dz2 < 6.0 * 0.4 * 3 + 2, `moved ${dz2.toFixed(1)} m in 0.4 s`);
  cs.forEach((c) => c.close()); await sleep(900); }

// ============ hostile input ============
{ const { cs } = await startMatch(2); const [a] = cs as [C, C];
  a.send({ t: 'in', c: [[1, 'x', 0, 0, 0, 0]] }); a.send({ t: 'in', c: [[1, 0, 1e300, NaN, 0, 0]] }); a.send({ t: 'in', c: 'nope' }); a.send({ t: 'in', c: [] });
  a.send({ t: 'in', c: Array.from({ length: 13 }, (_, i) => wireCmd(i)) });
  await sleep(150); ok('malformed input messages do not crash or disconnect', !a.closed && lastSnap(a).me.every(Number.isFinite));
  a.send({ t: 'teleport', x: 1000, y: 1000, z: 1000 }); ok('unknown message types are rejected (no teleport message exists)', await a.expectError('bad_message'));
  a.send({ t: 'in', c: [[1, 0, 0, 0, 0, 0xffffff]] }); await sleep(100);
  ok('absurd button bits are masked, not trusted', !a.closed);
  // a flood of garbage commands gets the connection dropped
  for (let i = 0; i < 40; i++) a.send({ t: 'in', c: Array.from({ length: 12 }, () => [1, 'bad', 0, 0, 0, 0]) });
  const cl = await a.closedWithin(2000); ok('persistent invalid commands get the client disconnected', !!cl && cl.code === 1008, `code=${cl?.code}`);
  cs.forEach((c) => c.close()); await sleep(900); }

// ============ protocol abuse ============
{ const c = await C.connect('Abuser'); c.ws.send('not json at all'); ok('garbage text -> bad_message, stays connected', (await c.expectError('bad_message')) && !c.closed);
  c.ws.send(Buffer.from([1, 2, 3])); const cb = await c.closedWithin(1000); ok('binary frames are refused', !!cb && cb.code === 1003, `code=${cb?.code}`);
  const big = await C.connect('Big'); big.ws.send('{"t":"ping","ts":1,"pad":"' + 'x'.repeat(8000) + '"}'); const cl = await big.closedWithin(1000); ok('oversized payload closes the socket', !!cl && cl.code === 1009, `code=${cl?.code}`);
  const fl = await C.connect('Flood'); let rl = false; fl.ws.on('message', (d) => { if (d.toString().includes('rate_limited')) rl = true; });
  const t0 = Date.now(); while (Date.now() - t0 < 4500 && !fl.closed) { for (let i = 0; i < 8; i++) fl.send({ t: 'ping', ts: 1 }); await sleep(2); }
  ok('message flood is rate limited then disconnected', rl && !!fl.closed && fl.closed.code === 1008, `warned=${rl} code=${fl.closed?.code} after ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  const p = await C.connect('Pinger'); p.send({ t: 'ping', ts: 123 }); const pong = (await p.wait((m) => m.t === 'pong')) as Extract<ServerMsg, { t: 'pong' }>; ok('ping -> pong echoes timestamp', pong.ts === 123);
  [c, big, p].forEach((x) => x.close()); }

// ============ disconnect / reconnect / host migration ============
{ const a = await C.connect('Host'); const code = await a.create(); const b = await C.connect('Guest'); await b.join(code);
  a.ws.terminate(); // hard drop
  const r = await b.roomWhere((r) => !r.players.find((p) => p.name === 'Host')!.connected);
  ok('disconnect is shown to the others immediately', !r.players.find((p) => p.name === 'Host')!.connected);
  ok('host migrates to a connected player', r.hostId === b.id);
  const a2 = await C.connect('Host', a.token, true);
  const w = a2.room ?? (await a2.roomWhere(() => true)); void w;
  ok('reconnect with token inside grace resumes the same seat', a2.id === a.id && a2.room!.players.some((p) => p.id === a.id && p.connected), `id ${a2.id}`);
  b.ws.terminate(); a2.ws.terminate(); await sleep(1100);
  ok('room is deleted once everyone has timed out', srv.game.rooms.size === 0, `rooms=${srv.game.rooms.size}`); }
{ const a = await C.connect('Stay'); const code = await a.create(); const b = await C.connect('Drop'); await b.join(code);
  b.ws.terminate(); await sleep(1100);
  ok('player who does not return within grace is removed from the room', a.room!.players.length === 1 && a.room!.players[0]!.id === a.id);
  const b2 = await C.connect('Drop', b.token); b2.send({ t: 'join', code }); await b2.roomWhere((r) => r.code === code);
  ok('expired token connects as a fresh player', b2.id !== b.id);
  const lv = await C.connect('Leaver'); await lv.join(code); lv.send({ t: 'leave' }); await lv.wait((m) => m.t === 'left'); await a.roomWhere((r) => r.players.length === 2);
  ok('explicit leave removes the player and confirms with "left"', a.room!.players.every((p) => p.id !== lv.id));
  const tk = await C.connect('Taker', b2.token); await sleep(200);
  ok('connecting twice with one token closes the older socket', !!(await b2.closedWithin(800)) && b2.closed!.code === 4001 && tk.id === b2.id, `code=${b2.closed?.code}`);
  [a, tk, lv].forEach((x) => x.close()); await sleep(900); }

// ============ match lifecycle ============
{ const { cs, code } = await startMatch(2); const [a, b] = cs as [C, C]; void code;
  b.send({ t: 'to_lobby' }); ok('non-host cannot end the match', await b.expectError('not_host'));
  a.send({ t: 'to_lobby' }); await b.roomWhere((r) => r.phase === 'lobby');
  ok('host returns everyone to the lobby with ready cleared', b.room!.players.every((p) => !p.ready));
  for (const c of cs) c.send({ t: 'ready', ready: true }); await a.roomWhere((r) => r.players.every((p) => p.ready));
  a.send({ t: 'start' }); await Promise.all(cs.map((c) => c.wait((m) => m.t === 'match')));
  await sleep(250); ok('a second match starts and streams snapshots (repeat play)', lastSnap(b).k > 0 && cs.every((c) => c.room!.phase === 'playing'));
  b.ws.terminate(); await sleep(150);
  const b2 = await C.connect('B', b.token); await b2.wait((m) => m.t === 'match', 2000);
  b2.snaps.length = 0; let seq = 0; for (let i = 0; i < 30; i++) { b2.send({ t: 'in', c: [wireCmd(seq++)] }); await sleep(16); }
  await sleep(200); const sb = lastSnap(b2);
  ok('reconnecting mid-match restores the player and input stream restarts at seq 0', sb.a >= 25 && sb.a <= 29, `ack=${sb.a}`);
  b2.ws.terminate(); await sleep(1100);
  await a.roomWhere((r) => r.phase === 'lobby', 1500);
  ok('match ends (back to lobby) when too few players remain', a.room!.phase === 'lobby' && a.room!.players.length === 1);
  a.close(); await sleep(900); }

// ============ round: roles, clock, rematch ============
{ const { cs } = await startMatch(3);
  type RoundMsg = Extract<ServerMsg, { t: 'round' }>;
  const r0 = (await cs[0]!.wait((m) => m.t === 'round')) as RoundMsg;
  ok('match start announces the round (countdown, 3 players, exactly one tagger)', r0.round.phase === 'countdown' && r0.round.players.length === 3 && r0.round.players.filter((p) => p.role === 'tagger').length === 1 && r0.round.taggerId === r0.round.players.find((p) => p.role === 'tagger')!.id);
  ok('every client is told the same tagger', (await Promise.all(cs.slice(1).map((c) => c.wait((m) => m.t === 'round') as Promise<RoundMsg>))).every((m) => m.round.taggerId === r0.round.taggerId));
  await sleep(150);
  const s0 = lastSnap(cs[0]!);
  ok('snapshots carry the round clock [phase, left, rescue, dimension, shiftIn]', Array.isArray(s0.r) && s0.r.length === 5 && s0.r[3] === 0 && s0.r[4] === -1 && s0.r[0] === 0 && s0.r[1]! > 0, JSON.stringify(s0.r));
  const active = (await cs[0]!.wait((m) => m.t === 'round' && m.round.phase === 'active', 2000)) as RoundMsg;
  ok('countdown ends and the round becomes active', active.round.phase === 'active');
  await sleep(100);
  ok('snapshot clock now reports the active phase counting down from the round length', lastSnap(cs[0]!).r[0] === 1 && lastSnap(cs[0]!).r[1]! > 85 && lastSnap(cs[0]!).r[1]! <= 180, JSON.stringify(lastSnap(cs[0]!).r));
  const host = cs.find((c) => c.id === cs[0]!.room!.hostId)!; const guest = cs.find((c) => c !== host)!;
  guest.send({ t: 'rematch' }); ok('non-host cannot rematch', await guest.expectError('not_host'));
  host.send({ t: 'rematch' }); ok('rematch refused while the round is still running', await host.expectError('wrong_phase'));
  // the tagger quits -> runners win
  const tagger = cs.find((c) => c.id === r0.round.taggerId)!;
  tagger.send({ t: 'leave' });
  const rest = cs.filter((c) => c !== tagger);
  const over = (await rest[0]!.wait((m) => m.t === 'round' && m.round.phase === 'over', 2000)) as RoundMsg;
  ok('tagger leaving ends the round: runners win', over.round.winner === 'runners' && over.round.reason.length > 0 && over.round.players.length === 2);
  const newHost = rest.find((c) => c.id === rest[0]!.room!.hostId)!; const other = rest.find((c) => c !== newHost)!;
  await rest[1]!.wait((m) => m.t === 'round' && m.round.phase === 'over', 2000);
  other.send({ t: 'rematch' }); ok('non-host cannot rematch after the round', await other.expectError('not_host'));
  newHost.send({ t: 'rematch' });
  const m2 = await Promise.all(rest.map((c) => c.wait((m) => m.t === 'match', 2000)));
  const r2 = (await newHost.wait((m) => m.t === 'round' && m.round.phase === 'countdown', 2000)) as RoundMsg;
  ok('host rematch starts a fresh round with the remaining players', m2.length === 2 && r2.round.players.length === 2 && r2.round.winner === null);
  newHost.send({ t: 'to_lobby' }); await other.roomWhere((r) => r.phase === 'lobby');
  ok('host can still return everyone to the lobby', other.room!.phase === 'lobby');
  cs.forEach((c) => c.close()); await sleep(900); }

// ============ gadgets over the wire ============
{ const { cs } = await startMatch(3);
  type RoundMsg = Extract<ServerMsg, { t: 'round' }>;
  const r0 = (await cs[0]!.wait((m) => m.t === 'round')) as RoundMsg;
  await cs[0]!.wait((m) => m.t === 'round' && m.round.phase === 'active', 2500);
  const tagger = cs.find((c) => c.id === r0.round.taggerId)!; const runner = cs.find((c) => c !== tagger)!;
  tagger.send({ t: 'use', g: 'invis' }); ok('server refuses a gadget the role does not have', await tagger.expectError('gadget'));
  runner.send({ t: 'use', g: 'nuke' }); ok('unknown gadget id is rejected as a bad message', await runner.expectError('bad_message'));
  runner.snaps.length = 0; runner.send({ t: 'use', g: 'boost' }); await sleep(250);
  const sn = lastSnap(runner);
  ok('snapshots carry gadget status: boost is active and on cooldown', sn.g.length === GADGET_ORDER.length * 3 && sn.g[3]! > 10 && sn.g[4]! > 2, JSON.stringify(sn.g.slice(3, 5)));
  ok('server applies the boost to the authoritative state (speedMul in the full state)', sn.me[35] === 1.5, String(sn.me[35]));
  runner.send({ t: 'use', g: 'boost' }); ok('second use while recharging is refused', await runner.expectError('gadget'));
  runner.send({ t: 'use', g: 'decoy' }); await sleep(250);
  ok('decoy shows up in everybody\'s snapshots', lastSnap(tagger).d.length === 1 && lastSnap(tagger).d[0]![0] === runner.id);
  runner.send({ t: 'use', g: 'invis' }); await sleep(250);
  ok('an invisible runner disappears from the tagger\'s snapshot (far away)', !lastSnap(tagger).o.some((v) => v[0] === runner.id));
  cs.forEach((c) => c.close()); await sleep(900); }

// ============ http ============
{ const h = await (await fetch(`http://127.0.0.1:${srv.port}/health`)).json() as { ok: boolean };
  ok('/health responds', h.ok === true);
  const tr = await fetch(`http://127.0.0.1:${srv.port}/%2e%2e/%2e%2e/%2e%2e/etc/passwd`); const body = await tr.text();
  ok('path traversal cannot read files outside the client dir', !body.includes('root:'), `status ${tr.status}`);
  const post = await fetch(`http://127.0.0.1:${srv.port}/`, { method: 'POST' }); ok('non-GET methods rejected', post.status === 405); }

await sleep(1000);
ok('no leaked rooms or sessions after all tests', srv.game.stats().rooms === 0, JSON.stringify(srv.game.stats()));
await srv.close();
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED'); process.exit(fails ? 1 : 0);
void BTN;
