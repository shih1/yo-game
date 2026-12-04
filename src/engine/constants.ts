export const FIXED_FPS = 60;
export const FIXED_DT = 1 / FIXED_FPS;

// Logical world coordinate space (16:9 centered around 0,0)
export const WORLD_WIDTH = 1280;
export const WORLD_HEIGHT = 720;

// Melee core tuning constants
export const DEFAULT_STOCKS = 4;
export const SHIELD_MAX_HP = 60;
export const SHIELD_DRAIN_PER_FRAME = 0.28;
export const SHIELD_REGEN_PER_FRAME = 0.14;
export const SHIELD_RADIUS_MAX = 44;
export const SHIELD_RADIUS_MIN = 18;

export const L_CANCEL_WINDOW = 7; // 7-frame Melee L-cancel window!
export const TECH_WINDOW = 20; // 20-frame Melee tech window
export const TECH_LOCKOUT_FRAMES = 40;
export const LEDGE_INVINCIBILITY_FRAMES = 30;
export const RESPAWN_INVINCIBILITY_FRAMES = 120;
export const WAVEDASH_LANDING_LAG = 10; // Authentic Melee 10-frame wavedash lag!
export const REGULAR_LANDING_LAG = 4;
export const AIRDODGE_FRAMES = 34;
export const AIRDODGE_INVINCIBLE_START = 4;
export const AIRDODGE_INVINCIBLE_END = 24;
export const SPOTDODGE_FRAMES = 22;
export const ROLL_FRAMES = 30;
export const GRAB_RANGE_X = 56;
export const GRAB_STARTUP = 7;
export const GRAB_ACTIVE = 3;
export const GRAB_TOTAL = 28;
export const DI_MAX_DEGREES = 18; // ±18 degrees Melee DI!

export const COUNTDOWN_TOTAL_FRAMES = 120; // 2 seconds ("3, 2, 1, FIGHT!")
