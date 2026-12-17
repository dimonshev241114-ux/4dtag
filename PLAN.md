# 4D TAG — Technical Plan

## Verified stack (installed and smoke-tested)
| Piece | Version | Notes |
|---|---|---|
| Three.js | 0.170.0 | rendering, skinned characters, PBR materials |
| Rapier (`@dimforge/rapier3d-compat`) | 0.14.0 | WASM embedded; character controller verified under Node 22 |
| ws | 8.x | WebSocket server |
| Vite | 6.x | client dev/build |
| TypeScript | 5.9 | strict everywhere |
| React | **not used** | HUD/menus are plain DOM + CSS. Avoids re-renders in the hot path and a dependency. Spec says "if appropriate". |

## Core architecture decision: one movement simulation, two runtimes
`shared/` holds the movement step, map collision data, gadget rules, portals, gravity zones and
the wire protocol. Rapier runs in **both** the browser (client-side prediction) and Node (server
authority). Clients send *inputs*, never positions. The server simulates them, validates
captures/gadgets/teleports, and broadcasts snapshots. The client predicts locally and
reconciles against server snapshots.

```
shared/   types, constants, protocol, math, map data, movement sim, gadget defs   (no DOM, no Three)
server/   rooms, lobby, match state machine, authoritative sim, snapshots        (Node, ws, Rapier)
client/   renderer, camera, input, prediction, characters, HUD, menus, audio     (Vite, Three, Rapier)
```

Client modules: `render/` `player/` `net/` `ui/` `audio/` `maps/` `gadgets/` `characters/`.

## Risks and how they are handled
1. **Gravity shifts with a kinematic character controller.** Rapier's controller assumes a fixed
   up-vector (settable per call via `setUp`). Plan: player state carries a `up` vector; movement
   is computed in a gravity-aligned frame; camera orientation is slerped on transitions.
2. **Wall-running and grapple on a kinematic controller.** Done as explicit movement modes in the
   sim (ray/shape casts for walls, spring-rope constraint for grapple), not as dynamic bodies.
3. **Determinism between client and server.** Fixed 60 Hz tick, same Rapier build, same map
   colliders, same step function. Reconciliation tolerates small drift.
4. **Character art.** Section 17 asks for realistic sci-fi soldiers with PBR, rigs, many
   animations. No external asset network access exists here, so no downloaded models. Plan:
   build an **original procedural humanoid** — realistic proportions, a real `THREE.Skeleton`
   with `SkinnedMesh`, armor plates/helmet/backpack as separate modular parts, PBR
   (`MeshStandardMaterial`/`MeshPhysicalMaterial`, generated normal/roughness maps), and
   procedurally driven animation clips blended on the skeleton. This will read as a
   stylised low-poly tactical soldier, **not** photoreal; this limitation is stated up front.
   If the user supplies glTF models later, the loader slot is designed to swap them in.
5. **Spec tension:** §11 asks for cartoon-colourful visuals, §17 for realistic humans. Resolved as
   the spec itself suggests: realistic soldiers in bright, surreal environments.
6. **"All five gadgets"** (Phase 5) but only four are defined. Build the four; the gadget system
   is data-driven so a fifth can be added; will ask which one is intended.
7. **Audio assets:** none available, so all sound is synthesised with WebAudio (music loop, SFX).
8. **Honest testing limits:** multiplayer is tested with real separate headless-Chromium
   sessions (Playwright is installed) against the real server. Real 4-human latency
   behaviour and subjective "feel" cannot be verified here.

## Phases (each ends playable, with a report)
1. Foundation: scaffold, Three scene, pointer-lock camera, basic movement on Rapier
2. Movement: jump, sprint, crouch/slide, double jump, wall-run, grapple
3. Multiplayer: server, rooms/codes, lobby, input-based sync, disconnect handling
4. Core loop: roles, capture, prison, rescue, timer, results, rematch
5. Gadgets (4 + extensibility)
6. 4D mechanics: portals, gravity zones, impossible rooms, dimension shift
7. Four maps
8. Characters, customization, animation, audio, polish, perf
9. Systematic multi-session testing and bug fixing

Character work is pulled earlier than phase 8 where needed for multiplayer visibility
(a basic rigged humanoid arrives in Phase 3 so remote players are not capsules).

---
## Phase 2 notes (movement) — decisions worth keeping
- **Ground detection is ours, not Rapier's.** `computedGrounded()` flickered on ~10% of ticks while walking on flat floor
  (the controller returns a periodic +skin-height correction). `movement.ts` now probes with 5 rays, glues the capsule to a
  constant 2 cm skin height, and uses a 3-tick coyote window. Flicker dropped to 0.2% (only against walls).
- **Stance change** refreshes Rapier's query pipeline (`phys.step()`) so the resized capsule is seen the same tick.
- **Wall-runnable / grappleable surfaces** are data flags on `BoxDef` (`wallRun`, `grapple`), enforced in the sim.
- **Wall runs cannot be chained:** a timeout forces a 1.6 s cooldown; wall jumps restore the air jump.
- **Events (`EV.*`)** are raised per tick by the sim for audio/VFX in Phase 8; they never drive authority.
- `speedMul` on `PlayerState` is the hook for the Phase-5 speed-boost gadget (server-driven).
- Known cost: `phys.step()` is called per player step; fine for static worlds, revisit in Phase 3 when 4 players share a world.

## Phase 3 notes
- Authority: server simulates every player from inputs (one cmd/tick + credit budget, queue cap 8, rate limit + abuse score, 4 KB frames). Clients predict with the same shared `stepPlayer`, reconcile on each 20 Hz snapshot (replay pending cmds, smoothed correction), and interpolate remotes 100 ms behind.
- Sessions resume by token (30 s grace, host migration); refresh during a match rejoins it.
- Character is an interim procedural bone-rigged soldier (`SoldierRig`); glTF swap-in and first-person arms are Phase 8.
- Client must `await initRapier()` before the UI exists (done in `main.ts`).
- Tests: `server/test/*.test.ts` (tsx) and the Playwright multi-session script (2 and 4 players, refresh-resume, leave, 3 restart cycles, leak check, console-error check).

## Phase 4 notes (rounds)
- `server/src/Round.ts` owns the rules on top of `GameSim`: countdown (everyone frozen via `freezeCmd`, look still works; client mirrors this for prediction) -> active -> over. Tagger is random but rotates on rematch.
- Capture: tagger within 1.3 m horizontally / 1.4 m vertically of a free, non-immune runner -> runner teleported into the barred prison cage.
- Rescue: a free runner standing on the green switch for 2 s frees ALL prisoners (3 s capture immunity); progress decays when they step off. Prisoners and the tagger cannot rescue.
- Win: tagger when every runner is caught; runners when the timer expires. Tagger leaving ends the round for the runners; all runners leaving ends it for the tagger.
- Protocol: `round` (RoundInfo on each change), snapshot `r=[phase,left,rescue]`, client `rematch` (host only, after the round is over).
- Prison is data in `MapDef.prison` (cells, switchPos, releasePos) so later maps just define their own.
- Tests: `server/test/round.test.ts` (rules, incl. 4x40 s cage-escape fuzz), round block in `server.test.ts`, Playwright full-round script.

## Phase 5 scope (agreed with user)
Gadgets: Invisibility, Speed Boost, Hologram Decoy, Mini Teleporter **plus a Freeze Gun that slows the tagger** (server-validated hit, temporary `speedMul` reduction, cooldown + limited use). Speed state already exists as `PlayerState.speedMul`; it must be part of the synced full state before this lands.

## Elimination + spectating (added after Phase 4)
- A runner caught `maxCaptures` (default 3, env `MAX_CAPTURES`) times is eliminated: frozen, invisible to others, and becomes a spectator who follows another runner in first person (click or arrow keys to switch).
- Anti-leak: the server never sends the tagger's position to spectators (`Round.canSee`), so an eliminated player cannot relay it; the client also never offers the tagger as a camera target.
- The tagger wins when every runner is caught or eliminated.

## Phase 5 notes (gadgets)
- Rules in `server/src/Gadgets.ts`; clients only send `{t:'use', g}`. Cooldowns, ammo, aim (from the server's own yaw/pitch), hits and effects are decided server-side. Defs/tuning in `shared/src/gadgets.ts`.
- Runners: Invisibility, Speed Boost, Hologram Decoy, Mini Teleporter, Freeze Gun (3 shots). Tagger: Speed Boost, Mini Teleporter. Not usable in countdown, in prison, when eliminated or after the round.
- Invisibility is enforced by the server: invisible players are omitted from other players' snapshots unless within 3 m (then sent with `VF.INVIS`, drawn as a ghost). Clients hide a remote whose data stops arriving.
- Decoys are server entities in `snap.d`, drawn as a copy of the owner (with name label); the tagger touching one pops it.
- Freeze Gun: hitscan vs the tagger's capsule, blocked by geometry, 45 m range. Slow = 35% speed for 3.5 s, then 2.5 s immunity (no permanent freeze). Boost x slow multiply.
- `speedMul` is part of the synced full state, so prediction adopts it from the server.
- Bug found by fuzzing: blink landed 1 cm from a wall just beyond its range; fixed by raycasting range+clearance.

## Phase 6 – 4D mechanics (done)
- Shared sim: portals (`PortalDef`, plane-crossing transit, velocity rotation, `yawBias`), gravity zones (moon / heavy / updraft with rise cap), dimension-specific boxes/portals/zones (`PhysicsWorld.setDimension`, `resolveDimensionOverlap`). `PlayerState` wire format is now 38 numbers (`yawBias` appended).
- Server: `Round` flips the dimension every `MapDef.shift.interval` s of active play, notice "DIMENSION SHIFT!", snapshot `r = [phase, left, rescue, dimension, shiftIn]`.
- Map: Dimension Lab (hut with two portal doors, hidden hall, endless corridor, three gravity zones, dimension-1 walls/bridge/rift portals, prison, shift 30 s / warn 4 s).
- Client: `PortalView` (render-to-texture portals, virtual camera = exit·Rot180·entry⁻¹·camera, oblique near-plane clip, thick pane, 2 live views max, half-res), `MapBuilder` (dimension grow/shrink animation, ghost preview during the warning, animated gravity-zone volumes), camera yaw = input yaw + yawBias, camera/remote interpolation cut at jumps (>2.5 m / >3.5 m), HUD dimension + SHIFT IN + gravity pills.
- Tests: `server/test/phase6.test.ts`, `server/test/shift.test.ts`, browser `dim-test.cjs` (portal walk-through, camera maths, prediction error, shift, warning).
- Known limits: portals render one level deep (a portal seen through a portal is a plain opening); shadows in the portal view come from the main viewer's shadow frustum; gravity-zone HUD is not browser-tested by walking in (covered by the sim tests).

## Phase 7 – maps (done)
- Engine: `MapDef` gained `mat` (surface kind per box), `deco` (visual-only instanced detail, never collides, never on the wire), `lights` (max 12 real point lights) and `env` (sun/hemi/fog/exposure/stars/sun disc). `Surfaces.ts` makes procedural PBR materials (concrete, metal, brick, asphalt, tile, wood, grass, rock, sand, rubber, glass, neon) with WORLD-space triplanar texturing, so any box at any size gets constant-scale detail and instancing works. `MapBuilder` batches boxes and deco into InstancedMeshes (about 50-70 draw calls for ~5,500 instances). The renderer builds an image-based reflection map from each map's sky.
- `maps/kit.ts` (`MapKit`): box/slab/room/stairs/windows/rail/crate/tank/pipe/lamp/strip helpers and the standard prison.
- Maps: Neon City (rainy night district, monorail, fire-escape towers, plaza), Sky Islands (11 islands, 11 plank bridges, waterfalls, ruins, catch layer with staircases back up), Crazy Factory (3-level plant, conveyors, boiler bank, crane gantry). Dimension Lab from Phase 6.
- Tests: `server/test/maps.test.ts` (every map: finite geometry, spawns/prison grounded, flood-fill reachability with hops, sealed cage, random-play fuzz), `server/test/mapsround.test.ts` (round start, capture, cage, rescue on every map), browser `maps-browser.cjs`.
- Known limits: deco (trees, shrubs, cables) does not collide; rock undersides and shadowed rooftops are dark; waterfalls and windmill blades are static; the Sky Islands grapple-only shrine is not covered by the flood fill.

## Phase 8 — Characters, audio, first-person arms, quality (done)
- `shared/look.ts`: Look {suit, armor, visor, helmet, pack}; sanitised on the server, relayed in lobby/match messages.
- `SoldierRig(accent, look)`: 4 helmets, 3 packs, 8 suit / 8 armour colours, 7 visors; `setTagger` = red hunter armour + crest/halo/spikes/blade, scale 1.07.
- `render/ViewModel.ts`: first-person arms + gloves (second render pass), idle/sprint/slide/air/crouch/wall-run/grapple poses, use/blink/freeze/hit cues.
- `audio/Audio.ts`: everything synthesised in Web Audio; positional footsteps per surface, movement loops, gadgets, round events, tension heartbeat, procedural music per map + menu.
- `ui/Preview.ts` + Customize screen; settings: quality (low–ultra), adaptive resolution governor, master/sfx/music volumes.
- Fixed: PMREM env render-target and sky geometry leak on every map load.

## Phase 9 — Systematic testing (done)
- `server/test/soak.test.ts`: 20 bots / 5 rooms / 2 rounds / reconnects — snapshots ≥19.7/s, loop p99 10 ms, no errors.
- `e2e4.cjs` (scratchpad): 4 real browser sessions — lobby, full-room refusal, looks relayed (12 pairs), capture, prison, rescue, reconnect mid-match, results, rematch (tagger rotates), back to lobby, no console errors.
- Full regression: server suites + mp/round/gadget/spec/dim/maps-browser/p8 all pass.
- Known gaps: no bloom; "land" viewmodel cue unwired; software-GL only tested (no real GPU numbers).

## Phase 10 — Minimap, classes, grenades (done)
- `client/ui/Minimap.ts`: round player-centred minimap (map baked once, rotates with the view); shows only what the server sends (hidden/invisible players have no pose), prison + switch markers.
- Grenades (`shared/gadgets.ts`, `server/Gadgets.ts`): Flashbang (blind + slow, depends on distance, facing and line of sight), Smoke (hides everyone inside from anyone >3 m), EMP (tagger: cancels runner invis/boost/decoys, jams cooldowns), Cryo (runner: slow field for the tagger). Server simulates the throw (ballistic, ray-collided, fuse); client only draws it (`render/Grenades.ts`) and plays fx/audio.
- Classes: runner Scout / Ghost / Support / Operative, tagger Hunter / Breacher / Stalker. Loadout (keys 1..n), cooldown multiplier and ammo bonus are enforced on the server; chosen per role in Customize, sent with hello / `class` message, announced in `match` (`cls`).
- Protocol: `class` msg, hello.cls, fx kinds throw/land/burst, MatchPlayer.cls. Status array is now 9 gadgets x 3.
- Duplicate-tab fix: a tab that inherits a copy of sessionStorage asks other tabs (BroadcastChannel) whether the token is in use and starts a fresh session if so.
- Tests: `server/test/grenades.test.ts`; browser: gren-test, dup, gadget-test (Operative class), full regression green.
- Known gaps: grenade flight on the client is predicted ballistically until the server's `land`; smoke is drawn as soft spheres (no volumetrics); bots not implemented yet.

## Phase 11 — Phantom class / 4D Shift (done)
- Gadget `phase` (10 s, cooldown 30 s, runner only): invisible to everyone (and so absent from snapshots and the minimap), revealed only within 1.5 m, movement x0.85, cancelled by EMP.
- Class `phantom` (4D Shift, Decoy, Boost), locked: needs the secret code (SHA-256 hash in `shared/gadgets.ts` `UNLOCK_HASH`; the code is typed in Settings). The server checks the code itself (`unlock` in hello / message) and falls back to Scout when a client claims Phantom without it.
- `client/render/PhaseFx.ts`: full-screen shader (scene -> render target -> depth-crease/silhouette neon edges, rainbow palette, mirror about the centre, rotating nested-cube lattice). Only changes how the local player sees the world.
- Tests: `server/test/phantom.test.ts`; browser `phantom-test.cjs`, `code-test.cjs`.
- Notes: unlocked state lives in the browser (localStorage); the server only verifies the code. Time is not slowed globally - the player is slower (x0.85).
