import { TICK_RATE } from './constants';
import type { ClassChoice, ClassId, GadgetId } from './gadgets';

export const PROTOCOL_VERSION = 1;
export const MAX_PLAYERS = 4;
export const MIN_PLAYERS = 2;
export const ROOM_CODE_LEN = 5;
/** No 0/O/1/I/L so codes can be read aloud. */
export const ROOM_CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const NAME_MAX = 16;
export const SNAPSHOT_RATE = 20;
export const SNAPSHOT_EVERY = TICK_RATE / SNAPSHOT_RATE;
export const ROUND_SECONDS_DEFAULT = 180;
export const ROUND_SECONDS_MIN = 30;
export const ROUND_SECONDS_MAX = 600;
/** Max input commands in one 'in' message. */
export const MAX_CMDS_PER_MSG = 12;
/** Player accent colours by slot (cyan, magenta, lime, amber). */
export const PLAYER_COLORS = [0x4cf2ff, 0xff3d9a, 0x9cff4c, 0xffb02e] as const;

import type { Look } from './look';

export type RoomPhase = 'lobby' | 'playing';

// ---------- round (one match = one round; rematch starts another) ----------
export type RoundPhase = 'countdown' | 'active' | 'over';
export const ROUND_PHASES: RoundPhase[] = ['countdown', 'active', 'over'];
export interface RoundPlayer {
  id: number;
  role: 'tagger' | 'runner';
  caught: boolean;
  /** runner out of the round (caught too many times); spectates instead */
  eliminated: boolean;
  captures: number;
  timesCaught: number;
  rescues: number;
  /** seconds this runner stayed free (final once the round is over) */
  survived: number;
}
export interface RoundInfo {
  phase: RoundPhase;
  taggerId: number;
  players: RoundPlayer[];
  winner: 'tagger' | 'runners' | null;
  reason: string;
  roundSeconds: number;
  /** captures after which a runner is eliminated */
  maxCaptures: number;
}

export interface PlayerInfo {
  id: number;
  name: string;
  ready: boolean;
  connected: boolean;
  host: boolean;
  color: number;
  look: Look;
}
export interface RoomSettings { mapId: string; roundSeconds: number }
export interface RoomInfo {
  code: string;
  phase: RoomPhase;
  hostId: number;
  isPublic: boolean;
  players: PlayerInfo[];
  settings: RoomSettings;
}

export type ErrorCode =
  | 'bad_message' | 'version' | 'room_not_found' | 'room_full' | 'room_in_progress' | 'not_in_room' | 'already_in_room'
  | 'gadget' | 'not_host' | 'not_ready' | 'need_players' | 'wrong_phase' | 'rate_limited' | 'bad_name' | 'bad_settings' | 'server_full';

/** One input command on the wire: [seq, moveX, moveZ, yaw, pitch, buttons]. */
export type WireCmd = [number, number, number, number, number, number];

// ---------- client -> server ----------
export type ClientMsg =
  | { t: 'hello'; v: number; name: string; token?: string; look?: Look; cls?: ClassChoice; unlock?: string }
  | { t: 'class'; cls: ClassChoice }
  | { t: 'unlock'; code: string }
  | { t: 'create' }
  | { t: 'join'; code: string }
  | { t: 'quick' }
  | { t: 'leave' }
  | { t: 'name'; name: string }
  | { t: 'look'; look: Look }
  | { t: 'ready'; ready: boolean }
  | { t: 'settings'; mapId?: string; roundSeconds?: number }
  | { t: 'start' }
  | { t: 'to_lobby' }
  | { t: 'rematch' }
  | { t: 'use'; g: GadgetId }
  | { t: 'in'; c: WireCmd[] }
  | { t: 'ping'; ts: number };

// ---------- server -> client ----------
export interface MatchPlayer { id: number; name: string; color: number; look: Look; state: number[]; /** the class this player plays this round (role-specific) */ cls?: ClassId }
export type ServerMsg =
  | { t: 'welcome'; id: number; token: string; v: number; resumed: boolean }
  | { t: 'room'; room: RoomInfo }
  | { t: 'left'; reason?: string }
  | { t: 'error'; code: ErrorCode; msg: string }
  | { t: 'notice'; msg: string }
  | { t: 'match'; mapId: string; tick: number; players: MatchPlayer[] }
  | { t: 'round'; round: RoundInfo }
  /** one-shot visual effect: 'freeze' beam / 'blink' / decoy 'pop' (a = start, b = end) */
  | { t: 'fx'; k: 'freeze' | 'blink' | 'pop' | 'throw' | 'land' | 'burst'; by: number; a: number[]; b: number[]; hit?: boolean; /** grenade type for throw/land/burst */ g?: GadgetId; /** burst: affected players as [id, seconds, id, seconds...] */ v?: number[] }
  /** r = [phaseIndex, secondsLeft, rescueProgress 0..1, dimension 0|1, secondsToNextShift (-1 = none)] */
  | { t: 'snap'; k: number; a: number; me: number[]; o: number[][]; r: number[]; g: number[]; d: number[][] }
  | { t: 'pong'; ts: number; k: number };

export const encodeMsg = (m: ClientMsg | ServerMsg): string => JSON.stringify(m);
