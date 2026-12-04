export type FighterId = "blitz" | "kensei" | "titan";
export type StageId = "obsidian_arena" | "sky_dojo";

// Input bitmask flags (fits cleanly in a single uint16 for 60Hz rollback packets)
export const INPUT_LEFT = 1 << 0;
export const INPUT_RIGHT = 1 << 1;
export const INPUT_UP = 1 << 2;
export const INPUT_DOWN = 1 << 3;
export const INPUT_JUMP = 1 << 4;
export const INPUT_ATTACK = 1 << 5;
export const INPUT_SPECIAL = 1 << 6;
export const INPUT_SHIELD = 1 << 7;
export const INPUT_GRAB = 1 << 8;
export const INPUT_MOD = 1 << 9; // Walk / Tilt modifier (like B0XX tilt mod)

export type InputBits = number;

export type ActionState =
  | "idle"
  | "walk"
  | "dash"
  | "run"
  | "run_brake"
  | "turn"
  | "crouch"
  | "jumpsquat"
  | "airborne"
  | "airdodge"
  | "landing"
  | "waveland"
  | "shield"
  | "shield_stun"
  | "shield_break"
  | "spotdodge"
  | "roll_f"
  | "roll_b"
  | "grab"
  | "grab_hold"
  | "grabbed"
  | "attack"
  | "hitstun"
  | "tumble"
  | "knockdown"
  | "tech_in_place"
  | "tech_f"
  | "tech_b"
  | "ledge_hang"
  | "ledge_getup"
  | "ledge_roll"
  | "helpless"
  | "respawn"
  | "dead";

export type MoveId =
  | "jab"
  | "ftilt"
  | "utilt"
  | "dtilt"
  | "dashAttack"
  | "fsmash"
  | "usmash"
  | "dsmash"
  | "nair"
  | "fair"
  | "bair"
  | "uair"
  | "dair"
  | "neutralB"
  | "sideB"
  | "upB"
  | "downB"
  | "fthrow"
  | "bthrow"
  | "uthrow"
  | "dthrow";

export interface HitboxSpec {
  id: number;
  startFrame: number; // 1-indexed frame
  endFrame: number;
  offsetX: number; // relative to fighter center, multiplied by facing
  offsetY: number; // relative to fighter feet (negative is up)
  radius: number;
  damage: number;
  baseKnockback: number;
  knockbackGrowth: number;
  angle: number; // degrees, 0 = forward, 90 = up, 270 = meteor spike, 361 = sakurai angle
  hitlagMult?: number;
  shieldDamage?: number;
  sweetspot?: boolean;
  electric?: boolean;
  setKnockback?: number; // fixed knockback (e.g., Fox Shine!)
}

export interface MoveData {
  id: MoveId;
  name: string;
  totalFrames: number;
  iasaFrame?: number; // Interruptible As Soon As
  landingLag?: number; // aerial landing lag (L-cancel halves this)
  isAerial?: boolean;
  isSpecial?: boolean;
  hitboxes: HitboxSpec[];
  // Optional movement impulses during move
  velocityChanges?: Array<{
    frame: number;
    vx?: number; // multiplied by facing
    vy?: number;
    set?: boolean; // true = overwrite velocity, false = add
  }>;
  // Special properties
  jumpCancelFrame?: number; // e.g. Shine frame 4!
  spawnsProjectile?: {
    frame: number;
    offsetX: number;
    offsetY: number;
    vx: number;
    vy: number;
    radius: number;
    damage: number;
    baseKnockback: number;
    knockbackGrowth: number;
    angle: number;
    life: number;
    color: string;
  };
  invincibleFrames?: [number, number];
  endsInHelpless?: boolean;
  canControlAir?: boolean;
}

export interface FighterAttributes {
  id: FighterId;
  name: string;
  archetype: string;
  tagline: string;
  accentColor: string;
  secondaryColor: string;
  hasSword?: boolean;
  weight: number; // Melee scale: Fox ~75, Marth ~87, Falcon ~104
  gravity: number; // px/f^2
  maxFallSpeed: number; // px/f
  fastFallSpeed: number; // px/f
  walkSpeed: number; // px/f
  dashSpeed: number; // px/f
  runSpeed: number; // px/f
  dashFrames: number; // initial dash window (for dash dancing!)
  traction: number; // ground friction px/f^2
  airAccel: number; // px/f^2
  airMaxSpeed: number; // px/f
  airFriction: number; // px/f^2
  jumpsquatFrames: number; // Fox: 3, Marth/Falcon: 4
  fullHopVel: number; // negative px/f
  shortHopVel: number; // negative px/f
  doubleJumpVel: number; // negative px/f
  airdodgeSpeed: number; // px/f
  width: number;
  height: number;
  moves: Record<MoveId, MoveData>;
}

export interface Platform {
  x: number; // left edge
  y: number; // top surface
  width: number;
  passThrough: boolean;
}

export interface StageData {
  id: StageId;
  name: string;
  subtitle: string;
  mainFloor: Platform;
  platforms: Platform[];
  ledges: { left: { x: number; y: number }; right: { x: number; y: number } };
  blastzones: { left: number; right: number; top: number; bottom: number };
  spawns: [{ x: number; y: number; facing: 1 | -1 }, { x: number; y: number; facing: 1 | -1 }];
  theme: {
    skyTop: string;
    skyBottom: string;
    accent: string;
    floorFill: string;
    floorEdge: string;
    platformFill: string;
    silhouette: string;
  };
}

export interface ProjectileState {
  id: number;
  owner: 0 | 1;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  damage: number;
  baseKnockback: number;
  knockbackGrowth: number;
  angle: number;
  life: number;
  color: string;
}

export interface FighterState {
  slot: 0 | 1;
  fighterId: FighterId;
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: 1 | -1;
  grounded: boolean;
  onPlatformIndex: number; // -1 = main floor or air, >=0 = platform index
  state: ActionState;
  stateFrame: number;
  stateDuration: number;
  // Combat / Damage
  damage: number; // 0.0 to 999.0
  stocks: number;
  hitlagFrames: number;
  hitstunFrames: number;
  invincibleFrames: number;
  // Movement flags
  jumpsUsed: number; // 0 = grounded, 1 = used ground jump, 2 = used double jump
  fastFalling: boolean;
  airdodgeDirX: number;
  airdodgeDirY: number;
  dropThroughTimer: number;
  ledgeCooldown: number;
  ledgeSide: -1 | 0 | 1;
  // Shield & Tech
  shieldHp: number;
  lCancelTimer: number; // counts down from 7 when shield pressed in air
  lCancelSuccessFlash: number; // visual cue frames
  techTimer: number; // counts down from 20 when shield pressed
  techLockout: number;
  // Active Move
  currentMove: MoveId | null;
  moveHitConnected: boolean; // prevents same move hitting same target repeatedly
  // Grab
  grabbedBy: -1 | 0 | 1;
  grabbing: -1 | 0 | 1;
  // Input edge tracking
  prevInput: InputBits;
  // Combo tracking
  comboCount: number;
  lastHitByFrame: number;
  // Pending launch velocity applied when hitlag ends (for authentic Melee DI!)
  pendingKnockbackVx: number;
  pendingKnockbackVy: number;
  pendingKnockbackMag: number;
  pendingLaunchAngle: number;
}

export type GameEventType =
  | "hit"
  | "sweetspot"
  | "shield_hit"
  | "shield_break"
  | "ko"
  | "lcancel"
  | "wavedash"
  | "tech"
  | "jump"
  | "dash"
  | "shine"
  | "grab"
  | "swing";

export interface GameEvent {
  type: GameEventType;
  x: number;
  y: number;
  slot: 0 | 1;
  magnitude?: number;
  angle?: number;
  color?: string;
}

export interface GameState {
  frame: number;
  stageId: StageId;
  matchStatus: "countdown" | "playing" | "finished";
  countdownFrames: number;
  winner: -1 | 0 | 1;
  hitstopGlobal: number;
  fighters: [FighterState, FighterState];
  projectiles: ProjectileState[];
  nextProjectileId: number;
  events: GameEvent[];
  trainingMode: boolean;
}
