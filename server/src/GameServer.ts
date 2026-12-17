import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type WebSocket from 'ws';
import {
  MAX_PLAYERS, UNLOCK_HASH, PROTOCOL_VERSION, ROOM_CODE_CHARS, ROOM_CODE_LEN, encodeMsg,
  type ClientMsg, type ErrorCode, type ServerMsg,
} from '@4dtag/shared';
import { CONFIG } from './config';
import { log } from './log';
import { Room } from './Room';
import { Session } from './Session';
import { parseClientMsg } from './validate';

const ERR_TEXT: Record<ErrorCode, string> = {
  bad_message: 'Invalid message.', version: 'Your game version does not match the server. Reload the page.',
  room_not_found: 'No room with that code.', room_full: 'That room is full.', gadget: 'Gadget unavailable.', room_in_progress: 'That match has already started.',
  not_in_room: 'You are not in a room.', already_in_room: 'You are already in a room.', not_host: 'Only the host can do that.',
  not_ready: 'Everyone must be ready first.', need_players: 'At least 2 players are needed.', wrong_phase: 'Not possible right now.',
  rate_limited: 'Slow down — too many messages.', bad_name: 'That name is not allowed.', bad_settings: 'Invalid settings.',
  server_full: 'The server is full. Try again shortly.',
};

export class GameServer {
  private sessions = new Map<number, Session>();
  private byToken = new Map<string, Session>();
  readonly rooms = new Map<string, Room>();
  private nextId = 1;
  private heartbeat: NodeJS.Timeout;
  private closed = false;

  constructor() {
    this.heartbeat = setInterval(() => this.beat(), CONFIG.heartbeatMs);
    this.heartbeat.unref?.();
  }

  stats() {
    return { sessions: this.sessions.size, rooms: this.rooms.size, playing: [...this.rooms.values()].filter((r) => r.phase === 'playing').length };
  }

  /** Advance every running match one 60 Hz tick. */
  tick(): void {
    for (const r of this.rooms.values()) {
      try { r.tick(); } catch (e) {
        // a fault in one room must never take the others down
        log(`room ${r.code}: tick failed, ending match`, e);
        try { r.toLobby('Server error - returned to lobby'); } catch (e2) { log(`room ${r.code}: recovery failed`, e2); }
      }
    }
  }

  // ---------- connections ----------
  attach(ws: WebSocket): void {
    let session: Session | null = null;
    const helloTimer = setTimeout(() => { if (!session) ws.close(4002, 'hello timeout'); }, CONFIG.helloTimeoutMs);

    ws.on('pong', () => { if (session) session.lastSeen = Date.now(); });
    ws.on('message', (data, isBinary) => {
      if (isBinary) { ws.close(1003, 'text only'); return; }
      const raw = data.toString();
      if (session) {
        session.lastSeen = Date.now();
        const rc = session.rateCheck();
        if (rc === 'abuse') { log(`session ${session.id}: rate abuse, closing`); ws.close(1008, 'rate limit'); return; }
        if (rc === 'drop') { if (session.shouldWarnRate()) this.err(session, 'rate_limited'); return; }
      }
      const parsed = parseClientMsg(raw);
      if (!parsed.ok) {
        if (parsed.reason === 'version') { ws.send(encodeMsg({ t: 'error', code: 'version', msg: ERR_TEXT.version })); ws.close(4003, 'version'); return; }
        if (session) this.err(session, 'bad_message', `Invalid message (${parsed.reason}).`); else ws.close(4004, 'bad hello');
        return;
      }
      const msg = parsed.msg;
      if (!session) {
        if (msg.t !== 'hello') { ws.close(4004, 'expected hello'); return; }
        clearTimeout(helloTimer);
        session = this.hello(ws, msg);
        return;
      }
      if (msg.t === 'hello') return; // ignore duplicate hellos
      try { this.handle(session, msg); } catch (e) {
        log(`session ${session.id}: handler for '${msg.t}' threw`, e);
        this.err(session, 'bad_message', 'The server could not process that request.');
      }
    });
    ws.on('close', () => {
      clearTimeout(helloTimer);
      if (session && session.ws === ws) this.disconnected(session);
    });
    ws.on('error', () => { /* 'close' follows; nothing to do */ });
  }

  private hello(ws: WebSocket, msg: Extract<ClientMsg, { t: 'hello' }>): Session | null {
    const existing = msg.token ? this.byToken.get(msg.token) : undefined;
    if (existing) {
      // resume: new socket takes over the session
      const old = existing.ws;
      existing.ws = ws;
      if (existing.graceTimer) { clearTimeout(existing.graceTimer); existing.graceTimer = null; }
      existing.lastSeen = Date.now();
      if (msg.name) existing.name = existing.room ? existing.name : msg.name;
      if (old && old !== ws) old.close(4001, 'replaced by a newer connection');
      log(`session ${existing.id} (${existing.name}) resumed`);
      existing.send({ t: 'welcome', id: existing.id, token: existing.token, v: PROTOCOL_VERSION, resumed: true });
      existing.room?.resume(existing);
      return existing;
    }
    if (this.sessions.size >= CONFIG.maxSessions) {
      ws.send(encodeMsg({ t: 'error', code: 'server_full', msg: ERR_TEXT.server_full })); ws.close(1013, 'full');
      return null;
    }
    const id = this.nextId++;
    const s = new Session(id, randomBytes(18).toString('base64url'), msg.name || `Player${id}`);
    s.ws = ws; if (msg.look) s.look = msg.look; if (msg.cls) s.classes = msg.cls; if (msg.unlock) s.unlocked = checkUnlock(msg.unlock);
    this.sessions.set(id, s); this.byToken.set(s.token, s);
    log(`session ${id} (${s.name}) connected`);
    s.send({ t: 'welcome', id, token: s.token, v: PROTOCOL_VERSION, resumed: false });
    return s;
  }

  private disconnected(s: Session): void {
    s.ws = null;
    if (!s.room) { this.dropSession(s); return; }
    log(`session ${s.id} (${s.name}) disconnected; holding seat for ${CONFIG.graceMs} ms`);
    s.room.memberDisconnected(s);
    s.graceTimer = setTimeout(() => { s.graceTimer = null; if (!s.connected) this.dropSession(s, 'timed out'); }, CONFIG.graceMs);
    s.graceTimer.unref?.();
  }

  private dropSession(s: Session, why = 'left'): void {
    if (s.graceTimer) { clearTimeout(s.graceTimer); s.graceTimer = null; }
    s.room?.leave(s, why);
    this.sessions.delete(s.id); this.byToken.delete(s.token);
  }

  private beat(): void {
    const now = Date.now();
    for (const s of this.sessions.values()) {
      const ws = s.ws; if (!ws) continue;
      if (now - s.lastSeen > CONFIG.deadAfterMs) { log(`session ${s.id}: heartbeat timeout`); ws.terminate(); continue; }
      try { ws.ping(); } catch { /* socket already closing */ }
    }
  }

  // ---------- message handling ----------
  private err(s: Session, code: ErrorCode, msg?: string): void { s.send({ t: 'error', code, msg: msg ?? ERR_TEXT[code] }); }

  private handle(s: Session, m: ClientMsg): void {
    switch (m.t) {
      case 'ping': s.send({ t: 'pong', ts: m.ts, k: s.room?.sim?.tickCount ?? 0 }); return;
      case 'in':
        if (!s.room) return;
        s.room.onInput(s, m.c);
        if (s.invalidCmds > CONFIG.maxInvalidCmds) { log(`session ${s.id}: too many invalid commands`); s.ws?.close(1008, 'invalid input'); }
        return;
      case 'create': {
        if (s.room) return this.err(s, 'already_in_room');
        const room = this.newRoom(false); room.join(s); return;
      }
      case 'join': {
        if (s.room) return this.err(s, 'already_in_room');
        const room = this.rooms.get(m.code);
        if (!room) return this.err(s, 'room_not_found');
        const e = room.join(s); if (e) this.err(s, e);
        return;
      }
      case 'quick': {
        if (s.room) return this.err(s, 'already_in_room');
        const open = [...this.rooms.values()].filter((r) => r.isPublic && r.phase === 'lobby' && r.members.length < MAX_PLAYERS && r.members.some((x) => x.connected));
        open.sort((a, b) => b.members.length - a.members.length); // fill the fullest open room first
        const room = open[0] ?? this.newRoom(true);
        const e = room.join(s); if (e) this.err(s, e);
        return;
      }
      case 'leave': {
        const room = s.room; if (!room) return this.err(s, 'not_in_room');
        room.leave(s); s.send({ t: 'left' }); return;
      }
      case 'name': { if (!s.room) { s.name = m.name; return; } const e = s.room.rename(s, m.name); if (e) this.err(s, e); return; }
      case 'class': { s.classes = m.cls; return; }
      case 'unlock': { s.unlocked = checkUnlock(m.code); s.send({ t: 'notice', msg: s.unlocked ? 'Secret class unlocked' : 'Wrong code' }); return; }
      case 'look': { s.look = m.look; s.room?.broadcastRoom(); return; }
      case 'ready': { if (!s.room) return this.err(s, 'not_in_room'); const e = s.room.setReady(s, m.ready); if (e) this.err(s, e); return; }
      case 'settings': { if (!s.room) return this.err(s, 'not_in_room'); const e = s.room.setSettings(s, m); if (e) this.err(s, e); return; }
      case 'start': { if (!s.room) return this.err(s, 'not_in_room'); const e = s.room.start(s); if (e) this.err(s, e); return; }
      case 'to_lobby': { if (!s.room) return this.err(s, 'not_in_room'); const e = s.room.toLobby('Returned to lobby', s); if (e) this.err(s, e); return; }
      case 'use': { if (!s.room) return this.err(s, 'not_in_room'); const why = s.room.onUse(s, m.g); if (why) this.err(s, 'gadget', why); return; }
      case 'rematch': { if (!s.room) return this.err(s, 'not_in_room'); const e = s.room.rematch(s); if (e) this.err(s, e); return; }
      case 'hello': return;
    }
  }

  private newRoom(isPublic: boolean): Room {
    let code = '';
    do { code = Array.from({ length: ROOM_CODE_LEN }, () => ROOM_CODE_CHARS[randomInt(ROOM_CODE_CHARS.length)]).join(''); } while (this.rooms.has(code));
    const room = new Room(code, isPublic, (r) => { this.rooms.delete(r.code); log(`room ${r.code} closed (${this.rooms.size} open)`); });
    this.rooms.set(code, room);
    log(`room ${code} created (${isPublic ? 'public' : 'private'})`);
    return room;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.heartbeat);
    for (const s of this.sessions.values()) { if (s.graceTimer) clearTimeout(s.graceTimer); s.ws?.close(1001, 'server shutting down'); }
    for (const r of this.rooms.values()) r.destroy();
    this.sessions.clear(); this.byToken.clear(); this.rooms.clear();
  }
}
export type { ServerMsg };

/** Constant-time-ish comparison of the code's SHA-256 with the stored hash. */
export function checkUnlock(code: string): boolean {
  const h = createHash('sha256').update(code).digest();
  return timingSafeEqual(h, Buffer.from(UNLOCK_HASH, 'hex'));
}
