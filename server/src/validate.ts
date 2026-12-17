import { MAPS, isGadgetId, MAX_CMDS_PER_MSG, NAME_MAX, PROTOCOL_VERSION, ROOM_CODE_CHARS, ROOM_CODE_LEN, ROUND_SECONDS_MAX, ROUND_SECONDS_MIN, sanitizeClasses, sanitizeLook, type ClientMsg } from '@4dtag/shared';

export type Parsed = { ok: true; msg: ClientMsg } | { ok: false; reason: string };
const bad = (reason: string): Parsed => ({ ok: false, reason });

/** Strip anything that is not a letter, digit, space or . _ - ; collapse spaces; cap length. Empty result => null. */
export function sanitizeName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.normalize('NFKC').replace(/[^\p{L}\p{N} ._-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX).trim();
  return s.length > 0 ? s : null;
}

export function normaliseCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const c = raw.trim().toUpperCase();
  if (c.length !== ROOM_CODE_LEN) return null;
  for (const ch of c) if (!ROOM_CODE_CHARS.includes(ch)) return null;
  return c;
}

export function parseClientMsg(raw: string): Parsed {
  let o: unknown;
  try { o = JSON.parse(raw); } catch { return bad('not json'); }
  if (typeof o !== 'object' || o === null || Array.isArray(o)) return bad('not an object');
  const m = o as Record<string, unknown>;
  switch (m.t) {
    case 'hello': {
      if (m.v !== PROTOCOL_VERSION) return bad('version');
      if (m.token !== undefined && (typeof m.token !== 'string' || m.token.length > 64)) return bad('token');
      const name = sanitizeName(m.name) ?? '';
      return { ok: true, msg: { t: 'hello', v: PROTOCOL_VERSION, name, token: m.token as string | undefined, look: sanitizeLook(m.look), cls: m.cls === undefined ? undefined : sanitizeClasses(m.cls), unlock: typeof m.unlock === 'string' && m.unlock.length <= 64 ? m.unlock : undefined } };
    }
    case 'create': case 'quick': case 'leave': case 'start': case 'to_lobby': case 'rematch':
      return { ok: true, msg: { t: m.t } as ClientMsg };
    case 'use': return isGadgetId(m.g) ? { ok: true, msg: { t: 'use', g: m.g } } : bad('gadget');
    case 'join': { const code = normaliseCode(m.code); return code ? { ok: true, msg: { t: 'join', code } } : bad('code'); }
    case 'class': return typeof m.cls === 'object' && m.cls !== null ? { ok: true, msg: { t: 'class', cls: sanitizeClasses(m.cls) } } : bad('class');
    case 'unlock': return typeof m.code === 'string' && m.code.length > 0 && m.code.length <= 64 ? { ok: true, msg: { t: 'unlock', code: m.code } } : bad('code');
    case 'look': return typeof m.look === 'object' && m.look !== null ? { ok: true, msg: { t: 'look', look: sanitizeLook(m.look) } } : bad('look');
    case 'name': { const name = sanitizeName(m.name); return name ? { ok: true, msg: { t: 'name', name } } : bad('name'); }
    case 'ready': return typeof m.ready === 'boolean' ? { ok: true, msg: { t: 'ready', ready: m.ready } } : bad('ready');
    case 'settings': {
      const out: { t: 'settings'; mapId?: string; roundSeconds?: number } = { t: 'settings' };
      if (m.mapId !== undefined) { if (typeof m.mapId !== 'string' || !Object.hasOwn(MAPS, m.mapId)) return bad('mapId'); out.mapId = m.mapId; }
      if (m.roundSeconds !== undefined) {
        if (typeof m.roundSeconds !== 'number' || !Number.isInteger(m.roundSeconds) || m.roundSeconds < ROUND_SECONDS_MIN || m.roundSeconds > ROUND_SECONDS_MAX) return bad('roundSeconds');
        out.roundSeconds = m.roundSeconds;
      }
      return { ok: true, msg: out };
    }
    case 'in': return Array.isArray(m.c) && m.c.length > 0 && m.c.length <= MAX_CMDS_PER_MSG ? { ok: true, msg: { t: 'in', c: m.c as never } } : bad('cmds');
    case 'ping': return typeof m.ts === 'number' && Number.isFinite(m.ts) ? { ok: true, msg: { t: 'ping', ts: m.ts } } : bad('ts');
    default: return bad('unknown type');
  }
}
