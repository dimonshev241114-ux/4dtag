/**
 * Cosmetic character customisation. Purely visual: the server only validates and relays it, nothing in the simulation reads it.
 * Each field is an index into a palette / list that the client defines the looks of.
 */
export interface Look {
  /** undersuit colour */ suit: number;
  /** armour colour */ armor: number;
  /** visor / accent glow: 0 = your team colour, 1.. = fixed colours */ visor: number;
  /** helmet style */ helmet: number;
  /** backpack style */ pack: number;
}
export const SUIT_COLORS = [0x1a2030, 0x2b2b2e, 0x1f3a2a, 0x3a2a1c, 0x3a1f2c, 0x24305a, 0x5a5a5e, 0x101010] as const;
export const ARMOR_COLORS = [0x2c3548, 0x3d3f45, 0x4a5a3a, 0x6a5a3a, 0x5a2d3a, 0x2d4a5a, 0x8a8e96, 0x1a1a1c] as const;
/** index 0 = the slot's team colour (resolved by the client) */
export const VISOR_COLORS = [0, 0x4cf2ff, 0xff3d9a, 0x9cff4c, 0xffb02e, 0xffffff, 0xa25cff] as const;
export const HELMET_NAMES = ['Standard', 'Heavy', 'Scout', 'Ghost'] as const;
export const PACK_NAMES = ['Thrusters', 'Battery', 'Antenna'] as const;
export const DEFAULT_LOOK: Look = { suit: 0, armor: 0, visor: 0, helmet: 0, pack: 0 };

const idx = (v: unknown, n: number): number => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < n ? v : 0);
/** Accepts anything, returns a valid Look (invalid fields fall back to the default). */
export function sanitizeLook(o: unknown): Look {
  const r = (typeof o === 'object' && o !== null ? o : {}) as Record<string, unknown>;
  return {
    suit: idx(r.suit, SUIT_COLORS.length), armor: idx(r.armor, ARMOR_COLORS.length), visor: idx(r.visor, VISOR_COLORS.length),
    helmet: idx(r.helmet, HELMET_NAMES.length), pack: idx(r.pack, PACK_NAMES.length),
  };
}
