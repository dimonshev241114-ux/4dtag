import type { MapDef } from './types';
import { TRAINING_MAP } from './training';
import { DIMLAB_MAP } from './dimlab';
import { NEONCITY_MAP } from './neoncity';
import { SKYISLANDS_MAP } from './skyislands';
import { FACTORY_MAP } from './factory';

/** Registry of every playable map, keyed by id. Server and client resolve map ids through this. */
export const MAPS: Record<string, MapDef> = {
  [TRAINING_MAP.id]: TRAINING_MAP,
  [NEONCITY_MAP.id]: NEONCITY_MAP,
  [SKYISLANDS_MAP.id]: SKYISLANDS_MAP,
  [FACTORY_MAP.id]: FACTORY_MAP,
  [DIMLAB_MAP.id]: DIMLAB_MAP,
};
export const DEFAULT_MAP_ID = TRAINING_MAP.id;

/** Resolve a map by id (undefined if unknown). */
export const getMap = (id: string): MapDef | undefined => MAPS[id];

export { TRAINING_MAP, DIMLAB_MAP, NEONCITY_MAP, SKYISLANDS_MAP, FACTORY_MAP };
