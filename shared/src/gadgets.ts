/** Gadget definitions shared by server (rules) and client (HUD). Times are seconds. */
export type GadgetId = 'invis' | 'boost' | 'decoy' | 'blink' | 'freeze' | 'flash' | 'smoke' | 'emp' | 'cryo' | 'phase';
export type GrenadeId = 'flash' | 'smoke' | 'emp' | 'cryo';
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

export const GADGET_ORDER: GadgetId[] = ['invis', 'boost', 'decoy', 'blink', 'freeze', 'flash', 'smoke', 'emp', 'cryo', 'phase'];
export const GRENADES: GrenadeId[] = ['flash', 'smoke', 'emp', 'cryo'];
export const isGrenade = (g: GadgetId): g is GrenadeId => (GRENADES as string[]).includes(g);

export const GADGETS: Record<GadgetId, GadgetDef> = {
  invis: { id: 'invis', name: 'Invisibility', key: 1, cooldown: 22, duration: 6, roles: ['runner'], blurb: 'Vanish for a few seconds. Only visible up close.' },
  boost: { id: 'boost', name: 'Speed Boost', key: 2, cooldown: 18, duration: 4, roles: ['runner', 'tagger'], blurb: 'Run 50% faster.' },
  decoy: { id: 'decoy', name: 'Hologram Decoy', key: 3, cooldown: 20, duration: 7, roles: ['runner'], blurb: 'A fake you runs ahead. Tagging it pops it.' },
  blink: { id: 'blink', name: 'Mini Teleporter', key: 4, cooldown: 14, duration: 0, roles: ['runner', 'tagger'], blurb: 'Blink up to 12 m where you are looking.' },
  freeze: { id: 'freeze', name: 'Freeze Gun', key: 5, cooldown: 2.5, duration: 3.5, roles: ['runner'], blurb: 'Hit the tagger to slow them. Limited ammo.' },
  flash: { id: 'flash', name: 'Flashbang', key: 6, cooldown: 12, duration: 0, roles: ['runner', 'tagger'], blurb: 'Blinds and slows everyone who sees it burst. Look away!' },
  smoke: { id: 'smoke', name: 'Smoke Grenade', key: 7, cooldown: 14, duration: 10, roles: ['runner', 'tagger'], blurb: 'A cloud that hides everyone inside it from anyone further than 3 m.' },
  emp: { id: 'emp', name: 'EMP Grenade', key: 8, cooldown: 22, duration: 0, roles: ['tagger'], blurb: 'Shuts down runner gadgets nearby: cancels invisibility and boost, jams cooldowns.' },
  phase: { id: 'phase', name: '4D Shift', key: 1, cooldown: 30, duration: 10, roles: ['runner'], blurb: 'Slip into the 4th dimension for 10 s: invisible to everyone (even on the minimap) but slower. Walls stay solid.' },
  cryo: { id: 'cryo', name: 'Cryo Grenade', key: 9, cooldown: 16, duration: 6, roles: ['runner'], blurb: 'Leaves a freezing field that heavily slows the tagger inside it.' },
};

export const GADGET_TUNING = {
  boostMul: 1.5,
  blinkRange: 12,
  /** gap kept between the landing point and a wall */
  blinkClearance: 0.8,
  decoySpeed: 6,
  /** invisible players are still revealed (shimmering) to anyone this close */
  invisRevealRadius: 3,
  phase: { revealRadius: 1.5, speedMul: 0.85 },
  grenade: { speed: 17, up: 0.22, gravity: 18, radius: 0.12 },
  flash: { fuse: 1.4, radius: 16, maxSeconds: 4.5, slowMul: 0.7, minSeconds: 0.4, ammo: 2 },
  smoke: { fuse: 1.1, radius: 4.5, seeWithin: 3, ammo: 2 },
  emp: { fuse: 1.5, radius: 10, cooldownPenalty: 8, ammo: 2 },
  cryo: { fuse: 1.3, radius: 5, slowMul: 0.5, ammo: 2 },
  freeze: { range: 45, ammo: 3, slowMul: 0.35, /** aim assist: how far from the body centre line a shot still hits */ hitRadius: 0.55, immuneSeconds: 2.5 },
} as const;

export const gadgetsFor = (role: Role): GadgetId[] => GADGET_ORDER.filter((g) => GADGETS[g].roles.includes(role));
export const isGadgetId = (v: unknown): v is GadgetId => typeof v === 'string' && (GADGET_ORDER as string[]).includes(v);

// ---------- classes (loadouts) ----------
export type ClassId = 'scout' | 'ghost' | 'support' | 'operative' | 'phantom' | 'hunter' | 'breacher' | 'stalker';
export interface ClassDef {
  id: ClassId; role: Role; name: string; blurb: string;
  /** gadgets in key order (key 1 = first) */
  loadout: GadgetId[];
  /** multiplies every cooldown (passive) */
  cdMul: number;
  /** extra ammo for limited gadgets (freeze gun, grenades) */
  ammoBonus: number;
}
export const CLASSES: Record<ClassId, ClassDef> = {
  scout: { id: 'scout', role: 'runner', name: 'Scout', blurb: 'Fast hands: all cooldowns 15% shorter. Boost, Teleporter, Flashbang, Decoy.', loadout: ['boost', 'blink', 'flash', 'decoy'], cdMul: 0.85, ammoBonus: 0 },
  ghost: { id: 'ghost', role: 'runner', name: 'Ghost', blurb: 'Master of hiding. Invisibility, Smoke, Decoy, Boost.', loadout: ['invis', 'smoke', 'decoy', 'boost'], cdMul: 1, ammoBonus: 0 },
  support: { id: 'support', role: 'runner', name: 'Support', blurb: 'Crowd control: +1 ammo. Freeze Gun, Cryo, Smoke, Boost.', loadout: ['freeze', 'cryo', 'smoke', 'boost'], cdMul: 1, ammoBonus: 1 },
  operative: { id: 'operative', role: 'runner', name: 'Operative', blurb: 'The classic kit, no grenades: Invisibility, Boost, Decoy, Teleporter, Freeze Gun.', loadout: ['invis', 'boost', 'decoy', 'blink', 'freeze'], cdMul: 1, ammoBonus: 0 },
  phantom: { id: 'phantom', role: 'runner', name: 'Phantom', blurb: 'SECRET class. 4D Shift (10 s invisible, slower, neon 4D vision), Decoy, Boost.', loadout: ['phase', 'decoy', 'boost'], cdMul: 1, ammoBonus: 0 },
  hunter: { id: 'hunter', role: 'tagger', name: 'Hunter', blurb: 'All-round chaser: cooldowns 10% shorter. Boost, Teleporter, Flashbang.', loadout: ['boost', 'blink', 'flash'], cdMul: 0.9, ammoBonus: 0 },
  breacher: { id: 'breacher', role: 'tagger', name: 'Breacher', blurb: 'Gadget breaker: +1 ammo. EMP, Flashbang, Boost.', loadout: ['emp', 'flash', 'boost'], cdMul: 1, ammoBonus: 1 },
  stalker: { id: 'stalker', role: 'tagger', name: 'Stalker', blurb: 'Ambusher. Teleporter, Smoke, EMP.', loadout: ['blink', 'smoke', 'emp'], cdMul: 1, ammoBonus: 0 },
};
/** Classes that must be unlocked with the secret code. */
export const LOCKED_CLASSES: ClassId[] = ['phantom'];
/** SHA-256 (hex) of the unlock code, so the code itself is not sitting in the source. */
export const UNLOCK_HASH = '3da09995d77bc53a5c965a0c9e976c47b4b0096765d24f514d27e20f2db2e250';
export const CLASS_IDS = Object.keys(CLASSES) as ClassId[];
export const DEFAULT_CLASSES = { runner: 'scout', tagger: 'hunter' } as const;
export interface ClassChoice { runner: ClassId; tagger: ClassId }
export const isClassId = (v: unknown): v is ClassId => typeof v === 'string' && Object.hasOwn(CLASSES, v);
export const classesFor = (role: Role): ClassDef[] => CLASS_IDS.map((c) => CLASSES[c]).filter((c) => c.role === role);
/** Validate a client-supplied choice: each entry must be a class of the right role, otherwise the default. */
export function sanitizeClasses(v: unknown): ClassChoice {
  const o = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>;
  const r = isClassId(o.runner) && CLASSES[o.runner].role === 'runner' ? o.runner : DEFAULT_CLASSES.runner;
  const t = isClassId(o.tagger) && CLASSES[o.tagger].role === 'tagger' ? o.tagger : DEFAULT_CLASSES.tagger;
  return { runner: r, tagger: t };
}
