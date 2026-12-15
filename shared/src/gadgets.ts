/** Gadget definitions shared by server (rules) and client (HUD). Times are seconds. */
export type GadgetId = 'invis' | 'boost' | 'decoy' | 'blink' | 'freeze';
export type Role = 'tagger' | 'runner';

export interface GadgetDef {
  id: GadgetId;
  name: string;
  /** number key on the keyboard */
  key: number;
  cooldown: number;
  /** length of the effect (0 = instant) */
  duration: number;
  roles: Role[];
  blurb: string;
}

export const GADGET_ORDER: GadgetId[] = ['invis', 'boost', 'decoy', 'blink', 'freeze'];

export const GADGETS: Record<GadgetId, GadgetDef> = {
  invis: { id: 'invis', name: 'Invisibility', key: 1, cooldown: 22, duration: 6, roles: ['runner'], blurb: 'Vanish for a few seconds. Only visible up close.' },
  boost: { id: 'boost', name: 'Speed Boost', key: 2, cooldown: 18, duration: 4, roles: ['runner', 'tagger'], blurb: 'Run 50% faster.' },
  decoy: { id: 'decoy', name: 'Hologram Decoy', key: 3, cooldown: 20, duration: 7, roles: ['runner'], blurb: 'A fake you runs ahead. Tagging it pops it.' },
  blink: { id: 'blink', name: 'Mini Teleporter', key: 4, cooldown: 14, duration: 0, roles: ['runner', 'tagger'], blurb: 'Blink up to 12 m where you are looking.' },
  freeze: { id: 'freeze', name: 'Freeze Gun', key: 5, cooldown: 2.5, duration: 3.5, roles: ['runner'], blurb: 'Hit the tagger to slow them. Limited ammo.' },
};

export const GADGET_TUNING = {
  boostMul: 1.5,
  blinkRange: 12,
  /** gap kept between the landing point and a wall */
  blinkClearance: 0.8,
  decoySpeed: 6,
  /** invisible players are still revealed (shimmering) to anyone this close */
  invisRevealRadius: 3,
  freeze: { range: 45, ammo: 3, slowMul: 0.35, /** aim assist: how far from the body centre line a shot still hits */ hitRadius: 0.55, immuneSeconds: 2.5 },
} as const;

export const gadgetsFor = (role: Role): GadgetId[] => GADGET_ORDER.filter((g) => GADGETS[g].roles.includes(role));
export const isGadgetId = (v: unknown): v is GadgetId => typeof v === 'string' && (GADGET_ORDER as string[]).includes(v);
