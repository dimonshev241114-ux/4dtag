import type { Vec3 } from '../vec';

/** Static axis-aligned or yaw-rotated box. Collision and rendering both come from this data. */
export interface BoxDef {
  pos: Vec3;           // centre
  size: Vec3;          // full extents
  yaw?: number;        // radians rotation about Y
  color: number;       // 0xRRGGBB
  emissive?: number;
  tag?: 'floor' | 'wall' | 'platform' | 'decor';
  /** Can be wall-run. Default: true for tag 'wall'. */
  wallRun?: boolean;
  /** Can be grappled. Default: true unless tag 'floor' or 'decor'. */
  grapple?: boolean;
  /** Exists only in this dimension (0 or 1). Undefined = always. Dimension boxes must be axis-aligned (no yaw). */
  dim?: 0 | 1;
  /** Surface look (visual only). Default 'panel'. */
  mat?: SurfaceKind;
}

export type SurfaceKind = 'panel' | 'concrete' | 'metal' | 'brick' | 'asphalt' | 'tile' | 'wood' | 'grass' | 'rock' | 'glass' | 'neon' | 'rubber' | 'sand';

/**
 * Visual-only detail (pipes, lamps, windows, props, skyline...). Never collides, never affects gameplay, never sent over the wire:
 * the client builds it from the map data. Placed instanced, so thousands are cheap.
 */
export interface DecoDef {
  shape: 'box' | 'cyl' | 'cone' | 'sphere';
  pos: Vec3;           // centre
  size: Vec3;          // box: extents; cyl/cone: (diameter, height, diameter); sphere: diameters
  yaw?: number; pitch?: number; roll?: number;   // radians, applied Y then X then Z
  color: number;
  emissive?: number;
  mat?: SurfaceKind;
}

export interface PointLightDef { pos: Vec3; color: number; intensity: number; range: number }

/** Lighting / atmosphere of a map. All optional; defaults match the original look. */
export interface EnvDef {
  sunColor?: number; sunIntensity?: number;
  /** direction FROM the target TO the sun (not normalised) */
  sunDir?: [number, number, number];
  hemiIntensity?: number;
  fogNear?: number; fogFar?: number;
  exposure?: number;
  /** number of stars to scatter on the sky dome (night maps) */
  stars?: number;
  /** soft sun disc / moon on the sky in the sunDir direction */
  sunDisc?: boolean;
}

export type Dim = 0 | 1;

/**
 * A two-way doorway to another place. `pos` is the centre of the opening, `yaw` gives its front: the front normal is
 * (-sin yaw, 0, -cos yaw) (same convention as a player's facing). Walking into the front of a portal puts you out of the front of
 * its `link`, rotated so that you keep walking "forward" through it. The opening itself must have no collider.
 */
export interface PortalDef {
  id: string;
  pos: Vec3;
  yaw: number;
  w: number;
  h: number;
  /** id of the portal this one leads to (which should link back) */
  link: string;
  color: number;
  dim?: Dim;
}

/** Box volume where gravity is scaled (1 = normal, 0.3 = moon, 2.2 = heavy, negative = updraft). */
export interface GravityZone {
  min: Vec3; max: Vec3;
  scale: number;
  color: number;
  dim?: Dim;
}

/** The world flips between dimension 0 and 1 on a timer; `warn` seconds before, clients show a warning. */
export interface ShiftDef { interval: number; warn: number }

/** Axis-aligned play volume for the player's capsule CENTRE. Enforced by the movement sim (invisible walls / ceiling). */
export interface MapBounds { min: Vec3; max: Vec3 }

/** Where captured runners are held and how they are freed. */
export interface PrisonDef {
  /** feet positions inside the cage, one per possible prisoner */
  cells: Vec3[];
  /** centre of the release switch (feet level); a free runner standing on it frees everyone */
  switchPos: Vec3;
  /** feet position (centre) where freed runners reappear; they are spread on a small ring */
  releasePos: Vec3;
}

export interface MapDef {
  id: string;
  name: string;
  skyTop: number;
  skyBottom: number;
  fog: number;
  spawns: Vec3[];
  taggerSpawn: Vec3;
  prison: PrisonDef;
  bounds: MapBounds;
  boxes: BoxDef[];
  portals?: PortalDef[];
  zones?: GravityZone[];
  shift?: ShiftDef;
  deco?: DecoDef[];
  lights?: PointLightDef[];
  env?: EnvDef;
}
