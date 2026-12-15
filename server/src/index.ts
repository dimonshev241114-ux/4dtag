import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WebSocketServer } from 'ws';
import { DT, initRapier } from '@4dtag/shared';
import { CONFIG } from './config';
import { GameServer } from './GameServer';
import { log } from './log';

const HERE = dirname(fileURLToPath(import.meta.url));
const DIST = resolve(HERE, '../../client/dist');
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.wasm': 'application/wasm', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.map': 'application/json',
};

function serveStatic(game: GameServer, req: IncomingMessage, res: ServerResponse): void {
  const url = new URL(req.url ?? '/', 'http://x');
  if (url.pathname === '/health') {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ ok: true, ...game.stats() }));
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
  if (!existsSync(DIST)) { res.writeHead(503, { 'content-type': 'text/plain' }).end('Client not built. Run: npm run build'); return; }
  let rel: string;
  try { rel = decodeURIComponent(url.pathname); } catch { res.writeHead(400).end(); return; }
  let file = normalize(join(DIST, rel));
  if (file !== DIST && !file.startsWith(DIST + sep)) { res.writeHead(403).end(); return; } // path traversal
  if (!existsSync(file) || !statSync(file).isFile()) file = join(DIST, 'index.html'); // SPA fallback
  const ext = extname(file);
  res.writeHead(200, { 'content-type': MIME[ext] ?? 'application/octet-stream', 'cache-control': file.includes(`${sep}assets${sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache', 'x-content-type-options': 'nosniff' });
  res.end(req.method === 'HEAD' ? undefined : readFileSync(file));
}

export interface RunningServer { port: number; game: GameServer; close: () => Promise<void> }

export async function startServer(port = CONFIG.port, host: string = CONFIG.host): Promise<RunningServer> {
  await initRapier(); // physics WASM must be ready before any match can start
  const game = new GameServer();
  const http = createServer((req, res) => serveStatic(game, req, res));
  const wss = new WebSocketServer({ server: http, path: '/ws', maxPayload: CONFIG.maxPayload, perMessageDeflate: false });
  wss.on('connection', (ws) => game.attach(ws));

  // fixed-timestep game loop: catches up after hiccups, never spirals (max 5 ticks per wake-up)
  const stepMs = DT * 1000;
  let last = performance.now(), acc = 0;
  const loop = setInterval(() => {
    const now = performance.now();
    acc = Math.min(acc + (now - last), stepMs * 5);
    last = now;
    while (acc >= stepMs) { game.tick(); acc -= stepMs; }
  }, 4);

  return new Promise((ok, fail) => {
    http.once('error', fail);
    http.listen(port, host, () => {
      const addr = http.address();
      const actual = typeof addr === 'object' && addr ? addr.port : port;
      log(`4D TAG server listening on http://${host}:${actual}  (ws path /ws)`);
      ok({
        port: actual, game,
        close: () => new Promise<void>((done) => {
          clearInterval(loop); game.close();
          for (const c of wss.clients) c.terminate();
          wss.close(() => { http.closeAllConnections?.(); http.close(() => done()); });
        }),
      });
    });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startServer().then((srv) => {
    const stop = () => { log('shutting down'); srv.close().then(() => process.exit(0)); };
    process.on('SIGINT', stop); process.on('SIGTERM', stop);
  }).catch((e) => { console.error('failed to start:', e); process.exit(1); });
}
