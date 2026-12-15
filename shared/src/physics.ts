import RAPIER from '@dimforge/rapier3d-compat';
import type { BoxDef, Dim, GravityZone, MapBounds, MapDef, PortalDef } from './maps/types';
import { PLAYER, DT } from './constants';
import type { Vec3 } from './vec';

export { RAPIER };

/** Interaction groups: (membership << 16) | filter. Players only collide with static geometry, never with each other. */
const GROUP_STATIC = 0x0001ffff;
const GROUP_PLAYER = 0x00020001;
/** Query filter used by the character controller and rays: sees static geometry only. */
export const QUERY_GROUPS = GROUP_PLAYER;
let initPromise: Promise<void> | null = null;
export function initRapier(): Promise<void> {
  return (initPromise ??= RAPIER.init());
}

export interface SurfaceFlags { wallRun: boolean; grapple: boolean }
export interface RayHit { toi: number; nx: number; ny: number; nz: number; flags: SurfaceFlags }

export interface PlayerBody {
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
}

/** Wraps a Rapier world holding a map's static geometry plus kinematic player capsules. Runs identically in browser and Node. */
export class PhysicsWorld {
  readonly world: RAPIER.World;
  readonly controller: RAPIER.KinematicCharacterController;
  private flags = new Map<number, SurfaceFlags>();
  readonly bounds: MapBounds;
  readonly map: MapDef;
  /** current dimension; boxes/portals/zones with a different `dim` are inactive */
  dimension: Dim = 0;
  /** colliders that only exist in one dimension */
  readonly dimBoxes: { col: RAPIER.Collider; box: BoxDef }[] = [];
  activePortals: PortalDef[] = [];
  activeZones: GravityZone[] = [];

  constructor(map: MapDef) {
    this.bounds = map.bounds;
    this.map = map;
    this.world = new RAPIER.World({ x: 0, y: 0, z: 0 });
    this.world.timestep = DT;
    for (const b of map.boxes) {
      const desc = RAPIER.ColliderDesc.cuboid(b.size.x / 2, b.size.y / 2, b.size.z / 2).setTranslation(b.pos.x, b.pos.y, b.pos.z).setCollisionGroups(GROUP_STATIC);
      if (b.yaw) {
        const h = b.yaw / 2;
        desc.setRotation({ x: 0, y: Math.sin(h), z: 0, w: Math.cos(h) });
      }
      const col = this.world.createCollider(desc);
      if (b.dim !== undefined) this.dimBoxes.push({ col, box: b });
      this.flags.set(col.handle, {
        wallRun: b.wallRun ?? b.tag === 'wall',
        grapple: b.grapple ?? (b.tag !== 'floor' && b.tag !== 'decor'),
      });
    }
    this.controller = this.world.createCharacterController(0.02);
    this.controller.setUp({ x: 0, y: 1, z: 0 });
    this.controller.setMaxSlopeClimbAngle((50 * Math.PI) / 180);
    this.controller.setMinSlopeSlideAngle((60 * Math.PI) / 180);
    this.controller.enableAutostep(0.4, 0.15, false);
    this.controller.disableSnapToGround(); // ground contact is handled in movement.ts
    this.controller.setApplyImpulsesToDynamicBodies(false);
    this.applyDimension();
    this.sync(); // populate the query pipeline with static geometry
  }

  private applyDimension(): void {
    for (const d of this.dimBoxes) d.col.setEnabled(d.box.dim === this.dimension);
    this.activePortals = (this.map.portals ?? []).filter((p) => p.dim === undefined || p.dim === this.dimension);
    this.activeZones = (this.map.zones ?? []).filter((z) => z.dim === undefined || z.dim === this.dimension);
  }

  /** Switch the world to a dimension. Callers must then move any player who ended up inside newly solid geometry (see resolveDimensionOverlap). */
  setDimension(d: Dim): void {
    if (d === this.dimension) return;
    this.dimension = d;
    this.applyDimension();
    this.sync();
  }

  portalById(id: string): PortalDef | undefined {
    return this.activePortals.find((p) => p.id === id);
  }

  /** gravity multiplier at a point (1 outside every zone) */
  gravityScaleAt(x: number, y: number, z: number): number {
    for (const zn of this.activeZones) {
      if (x >= zn.min.x && x <= zn.max.x && y >= zn.min.y && y <= zn.max.y && z >= zn.min.z && z <= zn.max.z) return zn.scale;
    }
    return 1;
  }

  addPlayer(pos: Vec3): PlayerBody {
    const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(pos.x, pos.y, pos.z));
    const collider = this.world.createCollider(RAPIER.ColliderDesc.capsule(PLAYER.halfCyl, PLAYER.radius).setCollisionGroups(GROUP_PLAYER), body);
    return { body, collider };
  }

  /** Cast a ray (dir must be unit length), ignoring the given player. Returns null on miss or non-static hit. */
  raycast(pb: PlayerBody, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxToi: number): RayHit | null {
    const hit = this.world.castRayAndGetNormal(new RAPIER.Ray({ x: ox, y: oy, z: oz }, { x: dx, y: dy, z: dz }), maxToi, true, undefined, QUERY_GROUPS, undefined, pb.body);
    if (!hit) return null;
    const flags = this.flags.get(hit.collider.handle);
    if (!flags) return null;
    return { toi: hit.timeOfImpact, nx: hit.normal.x, ny: hit.normal.y, nz: hit.normal.z, flags };
  }

  removePlayer(p: PlayerBody) {
    this.world.removeRigidBody(p.body);
  }

  /** Push moved/reshaped kinematic bodies into the query pipeline (much cheaper than a full world step). */
  sync() {
    this.world.updateSceneQueries();
  }

  dispose() {
    this.world.free();
  }
}
