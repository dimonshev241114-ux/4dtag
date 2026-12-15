// Load / soak test: 5 rooms x 4 bots (one room per map) play two full rounds each with random inputs and gadget use, one bot per room
// drops its socket mid-round and resumes. Checks every room finishes, snapshot rate stays near 20/s, no unexpected errors,
// event-loop lag stays low and memory does not balloon.
process.env.LOG = '0'; process.env.COUNTDOWN_S = '1'; process.env.GRACE_MS = '4000';
import WebSocket from 'ws';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { BTN, MAPS, PROTOCOL_VERSION, GADGET_ORDER, type RoomInfo, type ServerMsg } from '@4dtag/shared';
const { startServer } = await import('../src/index');

let fails = 0;
const ok = (name: string, cond: boolean, info = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${info ? '  ' + info : ''}`); if (!cond) fails++; };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

const srv = await startServer(0, '127.0.0.1');
const URL = `ws://127.0.0.1:${srv.port}/ws`;
const lag = monitorEventLoopDelay({ resolution: 5 }); lag.enable();
const rss0 = process.memoryUsage().rss;

class Bot {
  ws!: WebSocket; id = 0; token = ''; room: RoomInfo | null = null; snaps = 0; errors: string[] = []; rounds = 0; phase = ''; seq = 0;
  yaw = 0; mz = 1; btn = 0; timer: NodeJS.Timeout | null = null; playing = false; dropped = 0; resumed = false; firstSnapAt = 0; lastSnapAt = 0; gaps = 0;
  r: () => number;
  constructor(readonly name: string, seed: number) { this.r = rng(seed); this.yaw = this.r() * 6.28; }
  async connect(token?: string) {
    this.ws = new WebSocket(URL);
    this.ws.on('message', (d) => this.onMsg(JSON.parse(d.toString()) as ServerMsg));
    await new Promise<void>((res, rej) => { this.ws.once('open', () => res()); this.ws.once('error', rej); });
    this.send({ t: 'hello', v: PROTOCOL_VERSION, name: this.name, token });
    for (let i = 0; i < 100 && !this.id; i++) await sleep(20);
  }
  send(m: unknown) { if (this.ws.readyState === 1) this.ws.send(JSON.stringify(m)); }
  onMsg(m: ServerMsg) {
    switch (m.t) {
      case 'welcome': this.id = m.id; this.token = m.token; if (m.resumed) this.resumed = true; break;
      case 'room': this.room = m.room; break;
      case 'match': this.playing = true; break;
      case 'round': this.phase = m.round.phase; if (m.round.phase === 'over') { this.rounds++; } break;
      case 'snap': { this.snaps++; const now = Date.now(); if (!this.firstSnapAt) this.firstSnapAt = now; if (this.lastSnapAt && now - this.lastSnapAt > 400) this.gaps++; this.lastSnapAt = now; break; }
      case 'error': if (m.code !== 'gadget') this.errors.push(`${m.code}: ${m.msg}`); break;
    }
  }
  startPlaying() {
    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(() => {
      if (this.ws.readyState !== 1 || !this.playing) return;
      const cmds: number[][] = [];
      for (let i = 0; i < 3; i++) {
        if (this.r() < 0.04) this.yaw += (this.r() - 0.5) * 2.4;
        if (this.r() < 0.02) { this.mz = this.r() < 0.9 ? 1 : 0; this.btn = (this.r() < 0.7 ? BTN.SPRINT : 0) | (this.r() < 0.25 ? BTN.JUMP : 0) | (this.r() < 0.05 ? BTN.CROUCH : 0); }
        cmds.push([this.seq++, this.r() < 0.1 ? 1 : 0, this.mz, this.yaw, (this.r() - 0.5) * 0.5, this.btn | (this.r() < 0.03 ? BTN.JUMP : 0)]);
      }
      this.send({ t: 'in', c: cmds });
      if (this.r() < 0.01) this.send({ t: 'use', g: GADGET_ORDER[Math.floor(this.r() * GADGET_ORDER.length)] });
    }, 50);
  }
  stop() { if (this.timer) clearInterval(this.timer); this.ws.close(); }
}

const mapIds = Object.keys(MAPS);
const rooms: Bot[][] = [];
for (let ri = 0; ri < mapIds.length; ri++) {
  const bots = Array.from({ length: 4 }, (_, i) => new Bot(`R${ri}B${i}`, ri * 100 + i));
  await Promise.all(bots.map((b) => b.connect()));
  bots[0]!.send({ t: 'create' });
  for (let i = 0; i < 100 && !bots[0]!.room; i++) await sleep(20);
  const code = bots[0]!.room!.code;
  for (const b of bots.slice(1)) b.send({ t: 'join', code });
  for (let i = 0; i < 100 && bots[0]!.room!.players.length < 4; i++) await sleep(20);
  bots[0]!.send({ t: 'settings', mapId: mapIds[ri], roundSeconds: 30 });
  await sleep(100);
  rooms.push(bots);
}
ok('5 rooms x 4 bots set up', rooms.every((b) => b[0]!.room?.players.length === 4) && srv.game.stats().rooms === 5, JSON.stringify(srv.game.stats()));
ok('each room got its own map', rooms.every((b, i) => b[0]!.room?.settings.mapId === mapIds[i]));

const t0 = Date.now();
for (const bots of rooms) { for (const b of bots) b.send({ t: 'ready', ready: true }); }
await sleep(300);
for (const bots of rooms) { bots[0]!.send({ t: 'start' }); for (const b of bots) b.startPlaying(); }
await sleep(500);
ok('all 5 matches started', srv.game.stats().playing === 5, JSON.stringify(srv.game.stats()));

// mid-round: one bot per room drops and resumes
await sleep(8000);
const resumeResults: boolean[] = [];
await Promise.all(rooms.map(async (bots) => {
  const b = bots[2]!; const tok = b.token; const before = b.snaps;
  b.ws.terminate(); b.dropped++; b.resumed = false; b.playing = true;
  await sleep(600);
  b.id = 0; await b.connect(tok);
  await sleep(1500);
  resumeResults.push(b.resumed && b.snaps > before + 5);
}));
ok('a bot per room dropped its socket and resumed its seat mid-round (snapshots flow again)', resumeResults.every(Boolean), JSON.stringify(resumeResults));

// wait for round 1 to finish in every room
for (let i = 0; i < 400 && !rooms.every((b) => b.every((x) => x.rounds >= 1)); i++) await sleep(100);
ok('round 1 finished in every room for every bot', rooms.every((b) => b.every((x) => x.rounds >= 1)));
// rematch
for (const bots of rooms) bots[0]!.send({ t: 'rematch' });
await sleep(800);
ok('rematch started in all rooms', srv.game.stats().playing === 5, JSON.stringify(srv.game.stats()));
for (let i = 0; i < 500 && !rooms.every((b) => b.every((x) => x.rounds >= 2)); i++) await sleep(100);
ok('round 2 finished in every room for every bot', rooms.every((b) => b.every((x) => x.rounds >= 2)));

const dur = (Date.now() - t0) / 1000;
const rates = rooms.flat().map((b) => b.snaps / dur);
const minRate = Math.min(...rates);
console.log(`   ${rooms.flat().length} bots, ${dur.toFixed(0)} s, snapshot rate min ${minRate.toFixed(1)}/s avg ${(rates.reduce((a, c) => a + c, 0) / rates.length).toFixed(1)}/s`);
ok('every bot received snapshots at close to 20 Hz overall', minRate > 12, minRate.toFixed(1));
const gaps = rooms.flat().filter((b) => b.dropped === 0).reduce((a, b) => a + b.gaps, 0);
ok('no snapshot gaps over 400 ms for the bots that stayed connected', gaps === 0, String(gaps));
const errs = rooms.flat().flatMap((b) => b.errors);
ok('no unexpected protocol errors', errs.length === 0, errs.slice(0, 3).join(' | '));
const p99 = lag.percentile(99) / 1e6, max = lag.max / 1e6;
console.log(`   event loop delay p99 ${p99.toFixed(1)} ms, max ${max.toFixed(1)} ms`);
ok('event loop stays responsive under 20 players (p99 < 25 ms)', p99 < 25, `${p99.toFixed(1)} ms`);
const grow = (process.memoryUsage().rss - rss0) / 1e6;
ok('memory growth is bounded (< 250 MB)', grow < 250, `${grow.toFixed(0)} MB`);

for (const b of rooms.flat()) b.stop();
await sleep(300);
await srv.close();
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
process.exit(fails ? 1 : 0);
