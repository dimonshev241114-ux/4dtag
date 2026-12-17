import { PROTOCOL_VERSION, encodeMsg, type ClassChoice, type ClientMsg, type Look, type ServerMsg } from '@4dtag/shared';

export type ConnStatus = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'closed';

const TOKEN_KEY = '4dtag.token';
/**
 * A duplicated tab (or a window opened from another one) inherits a COPY of sessionStorage, including the session
 * token, which would make both tabs the same player. Before using a stored token we ask the other tabs whether one
 * of them is already using it; if so this tab discards it and joins as a fresh player. A plain refresh finds no
 * other owner, so it still resumes its seat.
 */
let liveToken: () => string | null = () => null;
let tokenChecked = false;
let chan: BroadcastChannel | null = null;
try {
  chan = new BroadcastChannel('4dtag-tabs');
  chan.onmessage = (e) => { const d = e.data as { q?: string }; if (d && typeof d.q === 'string' && d.q === liveToken()) chan!.postMessage({ a: d.q }); };
} catch { chan = null; }
async function dropTokenIfInUse(): Promise<void> {
  if (tokenChecked) return;
  tokenChecked = true;
  let token: string | null = null;
  try { token = sessionStorage.getItem(TOKEN_KEY); } catch { return; }
  if (!token || !chan) return;
  const inUse = await new Promise<boolean>((res) => {
    const c = new BroadcastChannel('4dtag-tabs');
    const t = setTimeout(() => { c.close(); res(false); }, 250);
    c.onmessage = (e) => { if ((e.data as { a?: string })?.a === token) { clearTimeout(t); c.close(); res(true); } };
    c.postMessage({ q: token });
  });
  if (inUse) { try { sessionStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ } }
}
const store = {
  get: (k: string) => { try { return sessionStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { sessionStorage.setItem(k, v); } catch { /* private mode */ } },
  del: (k: string) => { try { sessionStorage.removeItem(k); } catch { /* ignore */ } },
};

/** Resolve the websocket URL: same origin /ws by default, `?server=host:port` to point at another server. */
export function serverUrl(): string {
  const override = new URLSearchParams(location.search).get('server');
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  return `${proto}://${override ?? location.host}/ws`;
}

/**
 * WebSocket wrapper: hello/welcome handshake, token-based resume, automatic reconnect with backoff, RTT measurement.
 * The token lives in sessionStorage, so a page refresh resumes the same seat but two tabs are two players.
 */
export class Connection {
  status: ConnStatus = 'idle';
  id = 0;
  rtt = 0;
  onMessage: (m: ServerMsg) => void = () => {};
  onStatus: (s: ConnStatus, detail?: string) => void = () => {};
  private ws: WebSocket | null = null;
  private name = 'Player';
  private attempts = 0;
  private wantOpen = false;
  private retryTimer: number | null = null;
  private pingTimer: number | null = null;
  private welcomed: ((resumed: boolean) => void) | null = null;
  private failed: ((e: Error) => void) | null = null;
  /** gives up reconnecting after this many consecutive failures */
  static readonly MAX_ATTEMPTS = 8;

  get isOpen(): boolean { return this.status === 'open' && this.ws?.readyState === WebSocket.OPEN; }

  setName(n: string) { this.name = n; }
  /** cosmetic look sent with hello and whenever it changes */
  look: Look | undefined;
  setLook(l: Look) { this.look = l; if (this.isOpen) this.raw({ t: 'look', look: l }); }
  /** class choice per role, sent with hello and whenever it changes */
  cls: ClassChoice | undefined;
  /** secret unlock code (already validated locally; the server checks it again) */
  unlock: string | undefined;
  sendUnlock(code: string) { this.unlock = code; if (this.isOpen) this.raw({ t: 'unlock', code }); }
  setClass(c: ClassChoice) { this.cls = c; if (this.isOpen) this.raw({ t: 'class', cls: c }); }

  /** Open the connection (resumes an existing session if the tab has a token). Resolves once welcomed. */
  connect(name: string): Promise<boolean> {
    this.name = name;
    this.wantOpen = true;
    if (this.isOpen) return Promise.resolve(false);
    liveToken = () => (this.status === 'open' || this.status === 'connecting' || this.status === 'reconnecting' ? store.get(TOKEN_KEY) : null);
    return dropTokenIfInUse().then(() => new Promise<boolean>((res, rej) => { this.welcomed = res; this.failed = rej; this.open(false); }));
  }

  private setStatus(s: ConnStatus, detail?: string) { this.status = s; this.onStatus(s, detail); }

  private open(isRetry: boolean) {
    this.setStatus(isRetry ? 'reconnecting' : 'connecting');
    let ws: WebSocket;
    try { ws = new WebSocket(serverUrl()); } catch (e) { this.scheduleRetry(String(e)); return; }
    this.ws = ws;
    ws.onopen = () => {
      const token = store.get(TOKEN_KEY) ?? undefined;
      this.raw({ t: 'hello', v: PROTOCOL_VERSION, name: this.name, token, look: this.look, cls: this.cls, unlock: this.unlock });
    };
    ws.onmessage = (ev) => {
      let m: ServerMsg;
      try { m = JSON.parse(ev.data as string) as ServerMsg; } catch { return; }
      if (m.t === 'welcome') {
        this.id = m.id; store.set(TOKEN_KEY, m.token); this.attempts = 0;
        this.setStatus('open');
        this.startPing();
        this.welcomed?.(m.resumed); this.welcomed = null; this.failed = null;
      } else if (m.t === 'pong') {
        const sample = performance.now() - m.ts;
        this.rtt = this.rtt === 0 ? sample : this.rtt * 0.8 + sample * 0.2;
        return;
      } else if (m.t === 'error' && m.code === 'version') {
        this.wantOpen = false; // reconnecting cannot fix a version mismatch
      }
      this.onMessage(m);
    };
    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      this.stopPing(); this.ws = null;
      if (ev.code === 4001) { this.wantOpen = false; this.setStatus('closed', 'Opened in another tab or window'); this.failed?.(new Error('replaced')); return; }
      if (!this.wantOpen) { this.setStatus('closed', ev.reason || undefined); this.failed?.(new Error(ev.reason || 'closed')); return; }
      this.scheduleRetry(ev.reason);
    };
    ws.onerror = () => { /* onclose follows */ };
  }

  private scheduleRetry(detail?: string) {
    this.attempts++;
    if (this.attempts > Connection.MAX_ATTEMPTS) {
      this.wantOpen = false; this.setStatus('closed', 'Could not reach the server');
      this.failed?.(new Error('unreachable')); this.failed = null; this.welcomed = null;
      return;
    }
    this.setStatus('reconnecting', detail);
    const delay = Math.min(4000, 400 * 2 ** (this.attempts - 1));
    this.retryTimer = window.setTimeout(() => { this.retryTimer = null; if (this.wantOpen) this.open(true); }, delay);
  }

  private startPing() {
    this.stopPing();
    const ping = () => this.raw({ t: 'ping', ts: performance.now() });
    ping();
    this.pingTimer = window.setInterval(ping, 2000);
  }
  private stopPing() { if (this.pingTimer !== null) { clearInterval(this.pingTimer); this.pingTimer = null; } }

  private raw(m: ClientMsg) { if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(encodeMsg(m)); }

  send(m: ClientMsg): boolean {
    if (!this.isOpen) return false;
    this.ws!.send(encodeMsg(m));
    return true;
  }

  /** Intentional disconnect; forgets the session so the next connect starts fresh. */
  close(forget = true) {
    this.wantOpen = false;
    if (this.retryTimer !== null) { clearTimeout(this.retryTimer); this.retryTimer = null; }
    this.stopPing();
    if (forget) store.del(TOKEN_KEY);
    const ws = this.ws; this.ws = null;
    ws?.close(1000, 'bye');
    this.setStatus('closed');
  }
}
