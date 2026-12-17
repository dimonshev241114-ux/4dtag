import { DEFAULT_CLASSES, DEFAULT_LOOK, sanitizeClasses, sanitizeLook, type ClassChoice, type Look } from '@4dtag/shared';

export type Quality = 'low' | 'medium' | 'high' | 'ultra';
export interface Settings {
  sensitivity: number; fov: number; showStats: boolean;
  quality: Quality;
  /** render scale multiplier on top of the quality preset's own (0.5..1.25) */
  autoScale: boolean;
  master: number; sfx: number; music: number;
  look: Look;
  cls: ClassChoice;
}
const KEY = '4dtag.settings';
const DEFAULTS: Settings = { sensitivity: 1, fov: 85, showStats: false, quality: 'high', autoScale: true, master: 0.8, sfx: 1, music: 0.5, look: { ...DEFAULT_LOOK }, cls: { ...DEFAULT_CLASSES } };

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULTS, look: { ...DEFAULT_LOOK }, cls: { ...DEFAULT_CLASSES } };
    const o = JSON.parse(raw) as Partial<Settings>;
    const clamp = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
    const q = (['low', 'medium', 'high', 'ultra'] as const).find((x) => x === o.quality) ?? DEFAULTS.quality;
    return {
      sensitivity: clamp(o.sensitivity, 0.2, 3, 1), fov: clamp(o.fov, 70, 110, 85), showStats: o.showStats === true,
      quality: q, autoScale: o.autoScale !== false,
      master: clamp(o.master, 0, 1, DEFAULTS.master), sfx: clamp(o.sfx, 0, 1, 1), music: clamp(o.music, 0, 1, DEFAULTS.music),
      look: sanitizeLook(o.look), cls: sanitizeClasses(o.cls),
    };
  } catch { return { ...DEFAULTS, look: { ...DEFAULT_LOOK }, cls: { ...DEFAULT_CLASSES } }; }
}
export function saveSettings(s: Settings): void { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* storage unavailable */ } }

export const loadName = (): string => { try { return localStorage.getItem('4dtag.name') ?? ''; } catch { return ''; } };
export const saveName = (n: string): void => { try { localStorage.setItem('4dtag.name', n); } catch { /* ignore */ } };
