/** Simulation constants shared by client prediction and server authority. */
export const TICK_RATE = 60;
export const DT = 1 / TICK_RATE;

export const PLAYER = {
  radius: 0.35,
  /** half-height of the cylindrical part; total height = 2*(halfCyl+radius) = 1.8 */
  halfCyl: 0.55,
  eyeAboveCenter: 0.72,
} as const;
export const PLAYER_HEIGHT = 2 * (PLAYER.halfCyl + PLAYER.radius);

export const MOVE = {
  walkSpeed: 6.0,
  sprintSpeed: 9.5,
  groundAccel: 60,
  groundFriction: 10,
  airAccel: 14,
  gravity: 26,
  jumpSpeed: 8.8,
  terminalVelocity: 55,
  maxPitch: Math.PI / 2 - 0.02,
} as const;

/** Input button bits (see InputCmd.buttons). */
export const BTN = { JUMP: 1, SPRINT: 2, CROUCH: 4, HOOK: 8 } as const;

/** Event bits raised by a tick (for audio / VFX; never used for authority). */
export const EV = {
  JUMP: 1, AIR_JUMP: 2, LAND: 4, SLIDE_START: 8, WALLRUN_START: 16, WALLRUN_END: 32,
  WALL_JUMP: 64, HOOK_FIRE: 128, HOOK_ATTACH: 256, HOOK_RELEASE: 512, HOOK_MISS: 1024, PORTAL: 2048,
} as const;

/** Gravity zones: an updraft cannot accelerate you upward faster than this. */
export const ZONE = { maxRise: 9 } as const;

export const MOVE2 = {
  crouchHalfCyl: 0.25,
  crouchSpeed: 3.2,
  eyeBelowTop: 0.18,
  airJumps: 1,
  airJumpSpeed: 8.2,
  slide: { minSpeed: 6.5, boost: 1.18, maxSpeed: 12.5, duration: 0.95, friction: 1.6, steerAccel: 6, endSpeed: 3.2, cooldown: 0.45 },
  wall: {
    probe: 0.42, minSpeed: 4.0, speed: 8.6, maxSpeed: 13, gravity: 1.6, holdTime: 0.6, maxTime: 2.4, maxFall: 2.0,
    cooldown: 0.35, timeoutCooldown: 1.6, jumpOut: 7.0, jumpUp: 9.0, stick: 1.2, maxNormalY: 0.25,
  },
  hook: { range: 48, flySpeed: 90, pull: 42, maxSpeed: 30, minDist: 2.2, maxTime: 5, cooldown: 1.6, missCooldown: 0.6, releaseHop: 3, attachPop: 3.5, gravityScale: 0.35 },
} as const;

/** Tag round rules (server-authoritative; the client only displays them). */
export const ROUND = {
  countdownSeconds: 8,
  /** horizontal distance between player centres that counts as a tag, and max vertical difference */
  captureRadius: 1.3, captureDy: 1.4,
  /** a free runner must stand on the release switch this long to open the cell */
  rescueSeconds: 2.0, rescueRadius: 1.9, rescueDy: 2.2,
  /** capture immunity after being released */
  releaseGraceSeconds: 3,
} as const;
