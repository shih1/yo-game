import {
  AIRDODGE_FRAMES,
  AIRDODGE_INVINCIBLE_END,
  AIRDODGE_INVINCIBLE_START,
  COUNTDOWN_TOTAL_FRAMES,
  DEFAULT_STOCKS,
  DI_MAX_DEGREES,
  GRAB_ACTIVE,
  GRAB_RANGE_X,
  GRAB_STARTUP,
  GRAB_TOTAL,
  L_CANCEL_WINDOW,
  LEDGE_INVINCIBILITY_FRAMES,
  REGULAR_LANDING_LAG,
  RESPAWN_INVINCIBILITY_FRAMES,
  ROLL_FRAMES,
  SHIELD_DRAIN_PER_FRAME,
  SHIELD_MAX_HP,
  SHIELD_REGEN_PER_FRAME,
  SPOTDODGE_FRAMES,
  TECH_LOCKOUT_FRAMES,
  TECH_WINDOW,
  WAVEDASH_LANDING_LAG,
} from "./constants";
import { FIGHTERS } from "./fighters";
import { STAGES } from "./stages";
import {
  ActionState,
  FighterAttributes,
  FighterId,
  FighterState,
  GameEvent,
  GameState,
  HitboxSpec,
  INPUT_ATTACK,
  INPUT_DOWN,
  INPUT_GRAB,
  INPUT_JUMP,
  INPUT_LEFT,
  INPUT_MOD,
  INPUT_RIGHT,
  INPUT_SHIELD,
  INPUT_SPECIAL,
  INPUT_UP,
  InputBits,
  MoveData,
  MoveId,
  Platform,
  StageId,
} from "./types";

function createFighter(
  slot: 0 | 1,
  fighterId: FighterId,
  stageId: StageId,
  trainingMode: boolean
): FighterState {
  const spawn = STAGES[stageId].spawns[slot];
  return {
    slot,
    fighterId,
    x: spawn.x,
    y: spawn.y,
    vx: 0,
    vy: 0,
    facing: spawn.facing,
    grounded: true,
    onPlatformIndex: -1,
    state: "idle",
    stateFrame: 0,
    stateDuration: 0,
    damage: 0,
    stocks: trainingMode ? 99 : DEFAULT_STOCKS,
    hitlagFrames: 0,
    hitstunFrames: 0,
    invincibleFrames: 0,
    jumpsUsed: 0,
    fastFalling: false,
    airdodgeDirX: 0,
    airdodgeDirY: 0,
    dropThroughTimer: 0,
    ledgeCooldown: 0,
    ledgeSide: 0,
    shieldHp: SHIELD_MAX_HP,
    lCancelTimer: 0,
    lCancelSuccessFlash: 0,
    techTimer: 0,
    techLockout: 0,
    currentMove: null,
    moveHitConnected: false,
    grabbedBy: -1,
    grabbing: -1,
    prevInput: 0,
    comboCount: 0,
    lastHitByFrame: -999,
    pendingKnockbackVx: 0,
    pendingKnockbackVy: 0,
    pendingKnockbackMag: 0,
    pendingLaunchAngle: 0,
  };
}

export function createGameState(
  p1Fighter: FighterId,
  p2Fighter: FighterId,
  stageId: StageId,
  trainingMode = false
): GameState {
  return {
    frame: 0,
    stageId,
    matchStatus: trainingMode ? "playing" : "countdown",
    countdownFrames: trainingMode ? 0 : COUNTDOWN_TOTAL_FRAMES,
    winner: -1,
    hitstopGlobal: 0,
    fighters: [
      createFighter(0, p1Fighter, stageId, trainingMode),
      createFighter(1, p2Fighter, stageId, trainingMode),
    ],
    projectiles: [],
    nextProjectileId: 1,
    events: [],
    trainingMode,
  };
}

export function cloneGameState(state: GameState): GameState {
  return {
    frame: state.frame,
    stageId: state.stageId,
    matchStatus: state.matchStatus,
    countdownFrames: state.countdownFrames,
    winner: state.winner,
    hitstopGlobal: state.hitstopGlobal,
    fighters: [{ ...state.fighters[0] }, { ...state.fighters[1] }],
    projectiles: state.projectiles.map((p) => ({ ...p })),
    nextProjectileId: state.nextProjectileId,
    events: [],
    trainingMode: state.trainingMode,
  };
}

function getInputAxis(input: InputBits): { x: number; y: number } {
  const x = (input & INPUT_RIGHT ? 1 : 0) - (input & INPUT_LEFT ? 1 : 0);
  const y = (input & INPUT_DOWN ? 1 : 0) - (input & INPUT_UP ? 1 : 0);
  return { x, y };
}

function setState(f: FighterState, state: ActionState, duration = 0): void {
  f.state = state;
  f.stateFrame = 0;
  f.stateDuration = duration;
  if (state !== "attack") {
    f.currentMove = null;
    f.moveHitConnected = false;
  }
}

function startMove(f: FighterState, moveId: MoveId, events: GameEvent[]): void {
  const attr = FIGHTERS[f.fighterId];
  const move = attr.moves[moveId];
  f.state = "attack";
  f.stateFrame = 1; // Frame 1 is active immediately on the input frame (e.g., Frame-1 Shine!)
  f.stateDuration = move.totalFrames;
  f.currentMove = moveId;
  f.moveHitConnected = false;
  if (moveId === "downB" && f.fighterId === "blitz") {
    events.push({ type: "shine", x: f.x, y: f.y - 34, slot: f.slot, color: attr.accentColor });
  } else {
    events.push({ type: "swing", x: f.x, y: f.y - 38, slot: f.slot, color: attr.accentColor });
  }
}

function chooseGroundedAttack(f: FighterState, input: InputBits): MoveId {
  const { x, y } = getInputAxis(input);
  const isMod = (input & INPUT_MOD) !== 0;

  if (f.state === "dash" || f.state === "run") {
    if (y < 0) return "usmash"; // Jump-cancel / dash up-smash feel!
    return "dashAttack";
  }
  if (y < 0) return isMod ? "utilt" : "usmash";
  if (y > 0) return isMod ? "dtilt" : "dsmash";
  if (x !== 0) {
    f.facing = x > 0 ? 1 : -1;
    return isMod ? "ftilt" : "fsmash";
  }
  return "jab";
}

function chooseAerialAttack(f: FighterState, input: InputBits): MoveId {
  const { x, y } = getInputAxis(input);
  if (y < 0) return "uair";
  if (y > 0) return "dair";
  if (x !== 0) {
    return x === f.facing ? "fair" : "bair";
  }
  return "nair";
}

function chooseSpecial(f: FighterState, input: InputBits): MoveId {
  const { x, y } = getInputAxis(input);
  if (y < 0) {
    if (x !== 0) f.facing = x > 0 ? 1 : -1;
    return "upB";
  }
  if (y > 0) return "downB";
  if (x !== 0) {
    f.facing = x > 0 ? 1 : -1;
    return "sideB";
  }
  return "neutralB";
}

function computeKnockback(
  defenderDamage: number,
  moveDamage: number,
  weight: number,
  bkb: number,
  kbg: number,
  setKb?: number
): number {
  if (setKb !== undefined && setKb > 0) {
    // Fixed knockback formula (e.g. Fox Shine)
    return (setKb * 0.145) * (100 / (weight + 30));
  }
  // Authentic Melee knockback formula scaled to our pixel coordinate space
  const p = defenderDamage + moveDamage;
  const raw =
    ((((p / 10 + (p * moveDamage) / 20) * (200 / (weight + 100)) * 1.4) + 18) * (kbg / 100)) + bkb;
  return raw * 0.125;
}

function getEffectiveAngle(angle: number, kbMag: number, attackerFacing: 1 | -1): number {
  let deg = angle;
  if (deg === 361) {
    // Sakurai angle: low angle at low KB, 44 deg at high KB
    deg = kbMag < 7.5 ? 18 : 44;
  }
  if (attackerFacing === -1) {
    deg = 180 - deg;
  }
  return deg;
}

function applyDI(baseDeg: number, input: InputBits): number {
  const { x, y } = getInputAxis(input);
  if (x === 0 && y === 0) return baseDeg;
  // Project input perpendicular to launch vector (authentic Melee DI)
  const rad = (baseDeg * Math.PI) / 180;
  const lx = Math.cos(rad);
  const ly = -Math.sin(rad); // screen Y is down
  // Cross product determines which way to rotate launch angle
  const cross = lx * y - ly * x;
  const shift = -Math.sign(cross) * Math.min(1, Math.abs(cross)) * DI_MAX_DEGREES;
  return baseDeg + shift;
}

function applyHit(
  state: GameState,
  attackerSlot: 0 | 1,
  defender: FighterState,
  hb: {
    damage: number;
    baseKnockback: number;
    knockbackGrowth: number;
    angle: number;
    hitlagMult?: number;
    shieldDamage?: number;
    sweetspot?: boolean;
    electric?: boolean;
    setKnockback?: number;
  },
  facing: 1 | -1,
  hitX: number,
  hitY: number
): void {
  if (defender.invincibleFrames > 0 || defender.state === "dead" || defender.state === "respawn") {
    return;
  }

  const defAttr = FIGHTERS[defender.fighterId];

  // Check shield block
  if (defender.state === "shield" || defender.state === "shield_stun") {
    const shieldDmg = hb.shieldDamage ?? hb.damage * 1.15;
    defender.shieldHp -= shieldDmg;
    const hitlag = Math.max(3, Math.floor(hb.damage * 0.35 + 3));
    defender.hitlagFrames = hitlag;
    state.fighters[attackerSlot].hitlagFrames = hitlag;
    defender.vx += facing * Math.min(8, hb.damage * 0.45 + 2);

    if (defender.shieldHp <= 0) {
      defender.shieldHp = 0;
      setState(defender, "shield_break", 180);
      defender.vy = -12;
      defender.grounded = false;
      state.events.push({ type: "shield_break", x: hitX, y: hitY, slot: defender.slot });
    } else {
      const shieldStun = Math.max(4, Math.floor(hb.damage * 0.7 + 4));
      setState(defender, "shield_stun", shieldStun);
      state.events.push({ type: "shield_hit", x: hitX, y: hitY, slot: defender.slot });
    }
    return;
  }

  // Direct hit!
  defender.damage = Math.min(999, defender.damage + hb.damage);
  const kbMag = computeKnockback(
    defender.damage,
    hb.damage,
    defAttr.weight,
    hb.baseKnockback,
    hb.knockbackGrowth,
    hb.setKnockback
  );
  const baseDeg = getEffectiveAngle(hb.angle, kbMag, facing);
  const rad = (baseDeg * Math.PI) / 180;
  const vx = Math.cos(rad) * kbMag;
  const vy = -Math.sin(rad) * kbMag;

  // Hitlag (freeze frames)
  const hitlag = Math.max(
    3,
    Math.min(18, Math.floor((hb.damage * 0.38 + 3) * (hb.hitlagMult ?? 1)))
  );
  const hitstun = Math.max(8, Math.floor(kbMag * 3.1));

  defender.hitlagFrames = hitlag;
  state.fighters[attackerSlot].hitlagFrames = Math.max(3, Math.floor(hitlag * 0.85));
  defender.hitstunFrames = hitstun;
  defender.pendingKnockbackVx = vx;
  defender.pendingKnockbackVy = vy;
  defender.pendingKnockbackMag = kbMag;
  defender.pendingLaunchAngle = baseDeg;
  defender.vx = 0;
  defender.vy = 0;
  defender.fastFalling = false;
  defender.grabbing = -1;
  defender.grabbedBy = -1;

  // Combo counter
  if (defender.state === "hitstun" || defender.state === "tumble") {
    defender.comboCount += 1;
  } else {
    defender.comboCount = 1;
  }
  defender.lastHitByFrame = state.frame;

  setState(defender, "hitstun", hitstun);

  state.events.push({
    type: hb.sweetspot || hb.electric ? "sweetspot" : "hit",
    x: hitX,
    y: hitY,
    slot: attackerSlot,
    magnitude: kbMag,
    angle: baseDeg,
    color: FIGHTERS[state.fighters[attackerSlot].fighterId].accentColor,
  });
}

function getActiveHitboxes(f: FighterState): Array<{ spec: HitboxSpec; wx: number; wy: number }> {
  if (f.state !== "attack" || !f.currentMove) return [];
  const move = FIGHTERS[f.fighterId].moves[f.currentMove];
  const frame1 = f.stateFrame; // 1-indexed after increment
  const res: Array<{ spec: HitboxSpec; wx: number; wy: number }> = [];
  for (const hb of move.hitboxes) {
    if (frame1 >= hb.startFrame && frame1 <= hb.endFrame) {
      res.push({
        spec: hb,
        wx: f.x + hb.offsetX * f.facing,
        wy: f.y + hb.offsetY,
      });
    }
  }
  return res;
}

export function getHurtbox(f: FighterState): { x: number; y: number; w: number; h: number } {
  const attr = FIGHTERS[f.fighterId];
  const crouchH = f.state === "crouch" ? attr.height * 0.62 : attr.height;
  return {
    x: f.x - attr.width * 0.5,
    y: f.y - crouchH,
    w: attr.width,
    h: crouchH,
  };
}

function circleRectOverlap(
  cx: number,
  cy: number,
  r: number,
  rx: number,
  ry: number,
  rw: number,
  rh: number
): boolean {
  const closestX = Math.max(rx, Math.min(cx, rx + rw));
  const closestY = Math.max(ry, Math.min(cy, ry + rh));
  const dx = cx - closestX;
  const dy = cy - closestY;
  return dx * dx + dy * dy <= r * r;
}

function triggerWavedashOrLand(
  f: FighterState,
  attr: FighterAttributes,
  platformY: number,
  platformIdx: number,
  events: GameEvent[]
): void {
  f.y = platformY;
  f.vy = 0;
  f.grounded = true;
  f.onPlatformIndex = platformIdx;
  f.jumpsUsed = 0;
  f.fastFalling = false;

  // Wavedash / Waveland!
  if (f.state === "airdodge") {
    // Preserve high horizontal speed for crispy Melee wavedash slide!
    f.vx = f.airdodgeDirX * attr.airdodgeSpeed * 0.92;
    setState(f, "waveland", WAVEDASH_LANDING_LAG);
    events.push({ type: "wavedash", x: f.x, y: f.y, slot: f.slot, color: attr.accentColor });
    return;
  }

  // Tech check when landing in hitstun / tumble!
  if (f.state === "hitstun" || f.state === "tumble") {
    if (f.techTimer > 0) {
      f.techTimer = 0;
      const { x } = getInputAxis(f.prevInput);
      if (x > 0) {
        setState(f, "tech_f", 24);
        f.vx = 9.5;
      } else if (x < 0) {
        setState(f, "tech_b", 24);
        f.vx = -9.5;
      } else {
        setState(f, "tech_in_place", 20);
        f.vx = 0;
      }
      f.invincibleFrames = 18;
      events.push({ type: "tech", x: f.x, y: f.y, slot: f.slot });
      return;
    }
    setState(f, "knockdown", 28);
    f.vx *= 0.45;
    return;
  }

  // Aerial landing lag + L-CANCEL!
  if (f.state === "attack" && f.currentMove) {
    const move = attr.moves[f.currentMove];
    if (move.isAerial && move.landingLag) {
      const lCanceled = f.lCancelTimer > 0;
      const lag = lCanceled ? Math.max(4, Math.floor(move.landingLag / 2)) : move.landingLag;
      if (lCanceled) {
        f.lCancelSuccessFlash = 14;
        events.push({ type: "lcancel", x: f.x, y: f.y, slot: f.slot });
      }
      f.lCancelTimer = 0;
      setState(f, "landing", lag);
      return;
    }
  }

  if (f.state === "helpless") {
    setState(f, "landing", 18);
    return;
  }

  setState(f, "landing", REGULAR_LANDING_LAG);
}

function stepFighter(
  state: GameState,
  f: FighterState,
  other: FighterState,
  input: InputBits
): void {
  const attr = FIGHTERS[f.fighterId];
  const stage = STAGES[state.stageId];
  const justPressed = input & ~f.prevInput;
  const { x: axisX, y: axisY } = getInputAxis(input);

  // Timers
  if (f.invincibleFrames > 0) f.invincibleFrames--;
  if (f.lCancelTimer > 0) f.lCancelTimer--;
  if (f.lCancelSuccessFlash > 0) f.lCancelSuccessFlash--;
  if (f.techTimer > 0) f.techTimer--;
  if (f.techLockout > 0) f.techLockout--;
  if (f.dropThroughTimer > 0) f.dropThroughTimer--;
  if (f.ledgeCooldown > 0) f.ledgeCooldown--;

  // Record L-cancel & Tech window presses
  if (justPressed & INPUT_SHIELD) {
    if (!f.grounded) {
      f.lCancelTimer = L_CANCEL_WINDOW;
    }
    if (f.techLockout === 0) {
      f.techTimer = TECH_WINDOW;
      f.techLockout = TECH_LOCKOUT_FRAMES;
    }
  }

  // Shield regeneration when not shielding
  if (f.state !== "shield" && f.state !== "shield_stun" && f.state !== "shield_break") {
    f.shieldHp = Math.min(SHIELD_MAX_HP, f.shieldHp + SHIELD_REGEN_PER_FRAME);
  }

  // Handle dead / respawn
  if (f.state === "dead") {
    f.stateFrame++;
    if (f.stateFrame >= 45 && f.stocks > 0) {
      const spawn = stage.spawns[f.slot];
      f.x = spawn.x;
      f.y = -110;
      f.vx = 0;
      f.vy = 0;
      f.damage = 0;
      f.grounded = false;
      f.jumpsUsed = 0;
      f.fastFalling = false;
      f.comboCount = 0;
      f.shieldHp = SHIELD_MAX_HP;
      f.invincibleFrames = RESPAWN_INVINCIBILITY_FRAMES;
      setState(f, "respawn", 60);
    }
    f.prevInput = input;
    return;
  }

  if (f.state === "respawn") {
    f.stateFrame++;
    // Player can drop off respawn platform after 12f with any input
    if (f.stateFrame >= 60 || (f.stateFrame >= 12 && (input & (INPUT_LEFT | INPUT_RIGHT | INPUT_DOWN | INPUT_JUMP | INPUT_ATTACK | INPUT_SPECIAL)))) {
      setState(f, "airborne");
    }
    f.prevInput = input;
    return;
  }

  // Handle Hitlag (freeze frames) + apply Melee DI when hitlag ends!
  if (f.hitlagFrames > 0) {
    f.hitlagFrames--;
    if (f.hitlagFrames === 0 && f.pendingKnockbackMag > 0) {
      const finalDeg = applyDI(f.pendingLaunchAngle, input);
      const rad = (finalDeg * Math.PI) / 180;
      f.vx = Math.cos(rad) * f.pendingKnockbackMag;
      f.vy = -Math.sin(rad) * f.pendingKnockbackMag;
      if (f.vy < -1.5) {
        f.grounded = false;
        f.onPlatformIndex = -1;
      }
      f.pendingKnockbackMag = 0;
      f.pendingKnockbackVx = 0;
      f.pendingKnockbackVy = 0;
    }
    f.prevInput = input;
    return;
  }

  // Countdown lock
  if (state.matchStatus !== "playing") {
    f.prevInput = input;
    return;
  }

  // Grabbed state
  if (f.state === "grabbed") {
    f.stateFrame++;
    const grabber = other;
    f.x = grabber.x + grabber.facing * 26;
    f.y = grabber.y;
    f.vx = 0;
    f.vy = 0;
    if (f.stateFrame > 55 || grabber.state !== "grab_hold") {
      f.grabbedBy = -1;
      setState(f, f.grounded ? "idle" : "airborne");
    }
    f.prevInput = input;
    return;
  }

  f.stateFrame++;

  // =========================================================================
  // STATE MACHINE TRANSITIONS & ACTIONS
  // =========================================================================

  // Ledge hang options!
  if (f.state === "ledge_hang") {
    f.vx = 0;
    f.vy = 0;
    if (f.stateFrame > 160) {
      // Auto drop after hanging too long
      f.ledgeCooldown = 30;
      setState(f, "airborne");
    } else if (f.stateFrame >= 6) {
      if (justPressed & INPUT_DOWN) {
        f.ledgeCooldown = 25;
        f.y += 14;
        setState(f, "airborne");
      } else if (justPressed & INPUT_JUMP) {
        f.ledgeCooldown = 20;
        f.vy = attr.fullHopVel * 0.96;
        f.vx = -f.ledgeSide * attr.airMaxSpeed * 0.7;
        f.jumpsUsed = 1;
        setState(f, "airborne");
        state.events.push({ type: "jump", x: f.x, y: f.y, slot: f.slot });
      } else if (justPressed & (INPUT_SHIELD | INPUT_GRAB)) {
        f.invincibleFrames = 18;
        setState(f, "ledge_roll", 28);
      } else if ((justPressed & (INPUT_UP | INPUT_ATTACK | INPUT_SPECIAL)) || (axisX !== 0 && axisX === -f.ledgeSide)) {
        f.invincibleFrames = 14;
        setState(f, "ledge_getup", 22);
      }
    }
    f.prevInput = input;
    return;
  }

  if (f.state === "ledge_getup") {
    const ledge = f.ledgeSide < 0 ? stage.ledges.left : stage.ledges.right;
    const t = f.stateFrame / Math.max(1, f.stateDuration);
    f.x = ledge.x - f.ledgeSide * (28 * t);
    f.y = ledge.y;
    if (f.stateFrame >= f.stateDuration) {
      f.grounded = true;
      f.onPlatformIndex = -1;
      setState(f, "idle");
    }
    f.prevInput = input;
    return;
  }

  if (f.state === "ledge_roll") {
    const ledge = f.ledgeSide < 0 ? stage.ledges.left : stage.ledges.right;
    const t = f.stateFrame / Math.max(1, f.stateDuration);
    f.x = ledge.x - f.ledgeSide * (110 * t);
    f.y = ledge.y;
    if (f.stateFrame >= f.stateDuration) {
      f.grounded = true;
      f.onPlatformIndex = -1;
      setState(f, "idle");
    }
    f.prevInput = input;
    return;
  }

  // Grab hold -> Directional Throw!
  if (f.state === "grab_hold") {
    f.vx *= 0.7;
    let throwMove: MoveId | null = null;
    if (axisX !== 0) {
      throwMove = axisX === f.facing ? "fthrow" : "bthrow";
    } else if (axisY < 0) {
      throwMove = "uthrow";
    } else if (axisY > 0) {
      throwMove = "dthrow";
    } else if (f.stateFrame >= 24 || (justPressed & INPUT_ATTACK)) {
      throwMove = "fthrow";
    }
    if (throwMove) {
      other.grabbedBy = -1;
      other.state = "hitstun";
      f.grabbing = -1;
      startMove(f, throwMove, state.events);
    }
    f.prevInput = input;
    return;
  }

  // Grab whiff / active
  if (f.state === "grab") {
    if (f.stateFrame >= GRAB_STARTUP && f.stateFrame < GRAB_STARTUP + GRAB_ACTIVE) {
      const dx = (other.x - f.x) * f.facing;
      const dy = Math.abs(other.y - f.y);
      if (
        dx >= -10 &&
        dx <= GRAB_RANGE_X &&
        dy <= 48 &&
        other.invincibleFrames === 0 &&
        other.state !== "dead" &&
        other.state !== "respawn"
      ) {
        f.grabbing = other.slot;
        other.grabbedBy = f.slot;
        setState(f, "grab_hold", 40);
        setState(other, "grabbed", 40);
        state.events.push({ type: "grab", x: other.x, y: other.y - 36, slot: f.slot });
        f.prevInput = input;
        return;
      }
    }
    if (f.stateFrame >= f.stateDuration) {
      setState(f, "idle");
    }
  }

  // Jumpsquat -> Short Hop vs Full Hop (or Jump-Cancel Up-Smash / Grab!)
  if (f.state === "jumpsquat") {
    // Allow Jump-Cancel Grab or Jump-Cancel Up-Smash during jumpsquat (authentic Melee tech!)
    if (justPressed & INPUT_GRAB) {
      setState(f, "grab", GRAB_TOTAL);
      f.prevInput = input;
      return;
    }
    if ((justPressed & INPUT_ATTACK) && axisY < 0) {
      startMove(f, "usmash", state.events);
      f.prevInput = input;
      return;
    }
    if (f.stateFrame >= attr.jumpsquatFrames - 1) {
      const shortHop = (input & INPUT_JUMP) === 0;
      f.vy = shortHop ? attr.shortHopVel : attr.fullHopVel;
      f.grounded = false;
      f.onPlatformIndex = -1;
      f.jumpsUsed = 1;
      // Preserve horizontal momentum on jump, capped to airMaxSpeed * 1.15
      const maxJumpVx = attr.airMaxSpeed * 1.15;
      if (axisX !== 0) {
        f.vx = Math.max(-maxJumpVx, Math.min(maxJumpVx, f.vx * 0.8 + axisX * 2.5));
      } else {
        f.vx *= 0.78;
      }
      setState(f, "airborne");
      state.events.push({ type: "jump", x: f.x, y: f.y, slot: f.slot });

      // Instant Wavedash if shield pressed on first airborne frame!
      if (justPressed & INPUT_SHIELD) {
        triggerAirdodge(f, attr, axisX, axisY);
      }
    }
  }

  // Attack state progression
  if (f.state === "attack" && f.currentMove) {
    const move = attr.moves[f.currentMove];

    // Invincibility windows on specials (e.g. Shine f1, Dolphin Slash f1-5)
    if (move.invincibleFrames) {
      const [s, e] = move.invincibleFrames;
      if (f.stateFrame >= s && f.stateFrame <= e) {
        f.invincibleFrames = Math.max(f.invincibleFrames, 1);
      }
    }

    // Velocity changes
    if (move.velocityChanges) {
      for (const vc of move.velocityChanges) {
        if (vc.frame === f.stateFrame) {
          if (vc.vx !== undefined) {
            f.vx = vc.set ? vc.vx * f.facing : f.vx + vc.vx * f.facing;
          }
          if (vc.vy !== undefined) {
            f.vy = vc.set ? vc.vy : f.vy + vc.vy;
            if (f.vy < 0) {
              f.grounded = false;
              f.onPlatformIndex = -1;
            }
          }
        }
      }
    }

    // Projectile spawn (Blitz Laser)
    if (move.spawnsProjectile && move.spawnsProjectile.frame === f.stateFrame) {
      const sp = move.spawnsProjectile;
      state.projectiles.push({
        id: state.nextProjectileId++,
        owner: f.slot,
        x: f.x + sp.offsetX * f.facing,
        y: f.y + sp.offsetY,
        vx: sp.vx * f.facing,
        vy: sp.vy,
        radius: sp.radius,
        damage: sp.damage,
        baseKnockback: sp.baseKnockback,
        knockbackGrowth: sp.knockbackGrowth,
        angle: sp.angle,
        life: sp.life,
        color: sp.color,
      });
    }

    // Frame-4 Jump-Cancel Shine (authentic Fox tech!)
    if (
      move.jumpCancelFrame &&
      f.stateFrame >= move.jumpCancelFrame &&
      (justPressed & INPUT_JUMP)
    ) {
      if (f.grounded) {
        setState(f, "jumpsquat", attr.jumpsquatFrames);
      } else if (f.jumpsUsed < 2) {
        f.vy = attr.doubleJumpVel;
        f.jumpsUsed = 2;
        f.fastFalling = false;
        setState(f, "airborne");
        state.events.push({ type: "jump", x: f.x, y: f.y, slot: f.slot });
      }
    }

    // IASA (Interruptible As Soon As) cancel
    const canIasa = move.iasaFrame !== undefined && f.stateFrame >= move.iasaFrame;
    if (canIasa && (justPressed & (INPUT_ATTACK | INPUT_SPECIAL | INPUT_JUMP | INPUT_SHIELD | INPUT_GRAB))) {
      setState(f, f.grounded ? "idle" : "airborne");
    } else if (f.stateFrame >= move.totalFrames) {
      if (move.endsInHelpless && !f.grounded) {
        setState(f, "helpless");
      } else {
        setState(f, f.grounded ? "idle" : "airborne");
      }
    }
  }

  // Timed recovery states
  if (
    f.state === "landing" ||
    f.state === "waveland" ||
    f.state === "spotdodge" ||
    f.state === "roll_f" ||
    f.state === "roll_b" ||
    f.state === "tech_in_place" ||
    f.state === "tech_f" ||
    f.state === "tech_b" ||
    f.state === "knockdown" ||
    f.state === "shield_stun" ||
    f.state === "shield_break" ||
    f.state === "run_brake"
  ) {
    if (f.stateFrame >= f.stateDuration) {
      if (f.state === "shield_stun") {
        setState(f, (input & INPUT_SHIELD) ? "shield" : "idle");
      } else {
        setState(f, f.grounded ? "idle" : "airborne");
      }
    }
  }

  // Hitstun -> Tumble / Airborne
  if (f.state === "hitstun") {
    f.hitstunFrames--;
    if (f.hitstunFrames <= 0) {
      setState(f, f.grounded ? "idle" : "tumble");
    }
  }

  // Tumble cancel via jump / attack / airdodge
  if (f.state === "tumble" && !f.grounded) {
    if (justPressed & INPUT_JUMP && f.jumpsUsed < 2) {
      f.vy = attr.doubleJumpVel;
      f.jumpsUsed = 2;
      f.fastFalling = false;
      setState(f, "airborne");
      state.events.push({ type: "jump", x: f.x, y: f.y, slot: f.slot });
    } else if (justPressed & INPUT_ATTACK) {
      startMove(f, chooseAerialAttack(f, input), state.events);
    } else if (justPressed & INPUT_SPECIAL) {
      startMove(f, chooseSpecial(f, input), state.events);
    } else if (justPressed & INPUT_SHIELD) {
      triggerAirdodge(f, attr, axisX, axisY);
    }
  }

  // Airdodge progression
  if (f.state === "airdodge") {
    if (f.stateFrame >= AIRDODGE_INVINCIBLE_START && f.stateFrame <= AIRDODGE_INVINCIBLE_END) {
      f.invincibleFrames = Math.max(f.invincibleFrames, 1);
    }
    f.vx *= 0.89;
    f.vy *= 0.89;
    if (f.stateFrame >= AIRDODGE_FRAMES) {
      setState(f, "helpless");
    }
  }

  // =========================================================================
  // SHIELDING & OUT-OF-SHIELD (OoS) OPTIONS
  // =========================================================================
  if (f.state === "shield") {
    f.shieldHp -= SHIELD_DRAIN_PER_FRAME;
    if (f.shieldHp <= 0) {
      f.shieldHp = 0;
      setState(f, "shield_break", 180);
      f.vy = -12;
      f.grounded = false;
      state.events.push({ type: "shield_break", x: f.x, y: f.y - 36, slot: f.slot });
    } else if (justPressed & INPUT_JUMP) {
      // Jump-Cancel Out of Shield! (Wavedash OoS / Up-Smash OoS / Shine OoS)
      setState(f, "jumpsquat", attr.jumpsquatFrames);
    } else if (justPressed & (INPUT_GRAB | INPUT_ATTACK)) {
      // Shield Grab!
      setState(f, "grab", GRAB_TOTAL);
    } else if (axisY > 0 && (justPressed & INPUT_DOWN)) {
      f.invincibleFrames = 16;
      setState(f, "spotdodge", SPOTDODGE_FRAMES);
    } else if (axisX !== 0 && (justPressed & (INPUT_LEFT | INPUT_RIGHT))) {
      f.invincibleFrames = 16;
      const forward = axisX === f.facing;
      setState(f, forward ? "roll_f" : "roll_b", ROLL_FRAMES);
      f.vx = axisX * 10.5;
    } else if ((input & INPUT_SHIELD) === 0) {
      setState(f, "idle");
    }
  }

  // =========================================================================
  // GROUNDED FREE-ACTION STATES (idle, walk, dash, run, crouch)
  // =========================================================================
  const canActGrounded =
    f.grounded &&
    (f.state === "idle" ||
      f.state === "walk" ||
      f.state === "dash" ||
      f.state === "run" ||
      f.state === "crouch");

  if (canActGrounded) {
    // Platform drop-through
    if (
      f.onPlatformIndex >= 0 &&
      (justPressed & INPUT_DOWN) &&
      f.state !== "dash"
    ) {
      f.dropThroughTimer = 12;
      f.grounded = false;
      f.onPlatformIndex = -1;
      f.y += 4;
      f.vy = 2.5;
      setState(f, "airborne");
    } else if (justPressed & INPUT_JUMP) {
      setState(f, "jumpsquat", attr.jumpsquatFrames);
    } else if (justPressed & INPUT_GRAB) {
      setState(f, "grab", GRAB_TOTAL);
    } else if (justPressed & INPUT_SPECIAL) {
      startMove(f, chooseSpecial(f, input), state.events);
    } else if (justPressed & INPUT_ATTACK) {
      startMove(f, chooseGroundedAttack(f, input), state.events);
    } else if (input & INPUT_SHIELD) {
      setState(f, "shield");
    } else {
      // Movement & Melee Dash-Dance!
      const isWalkMod = (input & INPUT_MOD) !== 0;

      if (f.state === "dash") {
        // Dash-Dance: pressing opposite direction during initial dash instantly flips & re-dashes!
        if (axisX !== 0 && axisX !== f.facing) {
          f.facing = axisX > 0 ? 1 : -1;
          f.vx = f.facing * attr.dashSpeed;
          setState(f, "dash", attr.dashFrames);
          state.events.push({ type: "dash", x: f.x, y: f.y, slot: f.slot });
        } else if (f.stateFrame >= attr.dashFrames) {
          if (axisX === f.facing) {
            setState(f, "run");
          } else {
            setState(f, "idle");
          }
        } else {
          f.vx = f.facing * attr.dashSpeed;
        }
      } else if (f.state === "run") {
        if (axisX === f.facing) {
          f.vx = f.facing * attr.runSpeed;
        } else if (axisX === -f.facing) {
          f.facing = axisX > 0 ? 1 : -1;
          setState(f, "run_brake", 10);
        } else if (axisY > 0) {
          setState(f, "crouch");
        } else {
          setState(f, "run_brake", 8);
        }
      } else {
        // idle / walk / crouch
        if (axisX !== 0) {
          f.facing = axisX > 0 ? 1 : -1;
          if (isWalkMod) {
            f.vx = f.facing * attr.walkSpeed;
            if (f.state !== "walk") setState(f, "walk");
          } else {
            f.vx = f.facing * attr.dashSpeed;
            setState(f, "dash", attr.dashFrames);
            state.events.push({ type: "dash", x: f.x, y: f.y, slot: f.slot });
          }
        } else if (axisY > 0) {
          if (f.state !== "crouch") setState(f, "crouch");
        } else {
          if (f.state !== "idle") setState(f, "idle");
        }
      }
    }
  }

  // =========================================================================
  // AIRBORNE FREE-ACTION STATE
  // =========================================================================
  if (!f.grounded && f.state === "airborne") {
    if (justPressed & INPUT_SHIELD) {
      triggerAirdodge(f, attr, axisX, axisY);
    } else if (justPressed & INPUT_SPECIAL) {
      startMove(f, chooseSpecial(f, input), state.events);
    } else if (justPressed & INPUT_ATTACK) {
      startMove(f, chooseAerialAttack(f, input), state.events);
    } else if ((justPressed & INPUT_JUMP) && f.jumpsUsed < 2) {
      f.vy = attr.doubleJumpVel;
      f.jumpsUsed = 2;
      f.fastFalling = false;
      if (axisX !== 0) {
        f.vx = axisX * attr.airMaxSpeed * 0.92;
      }
      state.events.push({ type: "jump", x: f.x, y: f.y, slot: f.slot });
    }
  }

  // =========================================================================
  // PHYSICS INTEGRATION
  // =========================================================================
  const prevY = f.y;

  if (f.grounded) {
    // Apply traction when not actively dashing/running/walking
    if (
      f.state !== "dash" &&
      f.state !== "run" &&
      f.state !== "walk" &&
      f.state !== "roll_f" &&
      f.state !== "roll_b" &&
      f.state !== "tech_f" &&
      f.state !== "tech_b"
    ) {
      const friction = f.state === "waveland" ? attr.traction * 0.78 : attr.traction;
      if (Math.abs(f.vx) <= friction) {
        f.vx = 0;
      } else {
        f.vx -= Math.sign(f.vx) * friction;
      }
    } else if (
      f.state === "roll_f" ||
      f.state === "roll_b" ||
      f.state === "tech_f" ||
      f.state === "tech_b"
    ) {
      f.vx *= 0.9;
    }

    f.x += f.vx;

    // Check if walked/slid off platform edge
    const currentPlat =
      f.onPlatformIndex >= 0 ? stage.platforms[f.onPlatformIndex] : stage.mainFloor;
    if (f.x < currentPlat.x || f.x > currentPlat.x + currentPlat.width) {
      f.grounded = false;
      f.onPlatformIndex = -1;
      if (
        f.state === "idle" ||
        f.state === "walk" ||
        f.state === "dash" ||
        f.state === "run" ||
        f.state === "crouch" ||
        f.state === "waveland" ||
        f.state === "landing"
      ) {
        setState(f, "airborne");
      }
    }
  } else {
    // Airborne drift
    const allowDrift =
      f.state === "airborne" ||
      f.state === "helpless" ||
      (f.state === "attack" &&
        f.currentMove !== null &&
        Boolean(attr.moves[f.currentMove].canControlAir));

    if (allowDrift) {
      if (axisX !== 0) {
        f.vx += axisX * attr.airAccel;
        if (Math.abs(f.vx) > attr.airMaxSpeed && Math.sign(f.vx) === axisX) {
          // Gently decay toward airMaxSpeed rather than hard-clamping dash-jump momentum
          f.vx -= Math.sign(f.vx) * attr.airFriction * 1.5;
        }
      } else {
        if (Math.abs(f.vx) <= attr.airFriction) {
          f.vx = 0;
        } else {
          f.vx -= Math.sign(f.vx) * attr.airFriction;
        }
      }
    } else if (f.state === "hitstun" || f.state === "tumble") {
      // Air drag during knockback
      f.vx *= 0.985;
    }

    // Fast-fall trigger (tap down at or after apex!)
    if (
      (f.state === "airborne" || (f.state === "attack" && f.currentMove && attr.moves[f.currentMove].isAerial)) &&
      !f.fastFalling &&
      f.vy >= 0 &&
      (justPressed & INPUT_DOWN)
    ) {
      f.fastFalling = true;
      f.vy = attr.fastFallSpeed;
    }

    // Gravity (skipped during airdodge and certain specials)
    if (f.state !== "airdodge") {
      f.vy += attr.gravity;
      const cap = f.fastFalling ? attr.fastFallSpeed : attr.maxFallSpeed;
      if (f.vy > cap && f.state !== "hitstun") {
        f.vy = cap;
      }
    }

    f.x += f.vx;
    f.y += f.vy;

    // Platform & Main Floor Landing Collision
    if (f.vy >= 0) {
      // Main floor
      const floor = stage.mainFloor;
      if (
        f.x >= floor.x - 10 &&
        f.x <= floor.x + floor.width + 10 &&
        prevY <= floor.y + 4 &&
        f.y >= floor.y
      ) {
        triggerWavedashOrLand(f, attr, floor.y, -1, state.events);
      } else if (f.dropThroughTimer === 0 && (axisY <= 0 || f.state === "airdodge")) {
        // Drop-through platforms
        for (let i = 0; i < stage.platforms.length; i++) {
          const plat: Platform = stage.platforms[i];
          if (
            f.x >= plat.x &&
            f.x <= plat.x + plat.width &&
            prevY <= plat.y + 4 &&
            f.y >= plat.y
          ) {
            triggerWavedashOrLand(f, attr, plat.y, i, state.events);
            break;
          }
        }
      }
    }

    // Ledge Grab Check
    if (
      !f.grounded &&
      f.ledgeCooldown === 0 &&
      f.vy >= -2 &&
      (f.state === "airborne" || f.state === "helpless" || (f.state === "attack" && f.currentMove === "upB")) &&
      (input & INPUT_DOWN) === 0
    ) {
      const ledges: Array<{ side: -1 | 1; x: number; y: number }> = [
        { side: -1, x: stage.ledges.left.x, y: stage.ledges.left.y },
        { side: 1, x: stage.ledges.right.x, y: stage.ledges.right.y },
      ];
      for (const ledge of ledges) {
        const dx = f.x - ledge.x;
        const dy = f.y - ledge.y;
        const occupiedByOther = other.state === "ledge_hang" && other.ledgeSide === ledge.side;
        if (!occupiedByOther && Math.abs(dx) < 34 && dy > -10 && dy < 68) {
          f.x = ledge.x + ledge.side * 16;
          f.y = ledge.y + 40;
          f.vx = 0;
          f.vy = 0;
          f.facing = ledge.side < 0 ? 1 : -1;
          f.ledgeSide = ledge.side;
          f.jumpsUsed = 0;
          f.fastFalling = false;
          f.invincibleFrames = LEDGE_INVINCIBILITY_FRAMES;
          setState(f, "ledge_hang", 180);
          break;
        }
      }
    }
  }

  // Blastzone KO check
  const bz = stage.blastzones;
  if (f.x < bz.left || f.x > bz.right || f.y < bz.top || f.y > bz.bottom) {
    state.events.push({
      type: "ko",
      x: Math.max(bz.left + 30, Math.min(bz.right - 30, f.x)),
      y: Math.max(bz.top + 30, Math.min(bz.bottom - 30, f.y)),
      slot: f.slot,
      color: attr.accentColor,
    });
    if (!state.trainingMode) {
      f.stocks = Math.max(0, f.stocks - 1);
    }
    f.vx = 0;
    f.vy = 0;
    f.damage = 0;
    f.grabbing = -1;
    f.grabbedBy = -1;
    setState(f, "dead", 45);
    if (!state.trainingMode && f.stocks <= 0) {
      state.matchStatus = "finished";
      state.winner = f.slot === 0 ? 1 : 0;
    }
  }

  f.prevInput = input;
}

function triggerAirdodge(
  f: FighterState,
  attr: FighterAttributes,
  axisX: number,
  axisY: number
): void {
  let dx = axisX;
  let dy = axisY;
  // Normalize diagonal (and bias slightly down when holding left/right near ground for crispy keyboard wavedashing!)
  if (dx !== 0 && dy === 0) {
    dy = 0.55; // Slight downward angle so Jump -> Left/Right+Shield always wavedashes cleanly on keyboard!
  }
  const len = Math.hypot(dx, dy);
  if (len > 0) {
    dx /= len;
    dy /= len;
  }
  f.airdodgeDirX = dx;
  f.airdodgeDirY = dy;
  f.vx = dx * attr.airdodgeSpeed;
  f.vy = dy * attr.airdodgeSpeed;
  f.fastFalling = false;
  setState(f, "airdodge", AIRDODGE_FRAMES);
}

export function stepGame(state: GameState, inputs: [InputBits, InputBits]): void {
  state.events = [];
  state.frame++;

  if (state.matchStatus === "countdown") {
    state.countdownFrames--;
    if (state.countdownFrames <= 0) {
      state.matchStatus = "playing";
    }
  }

  // Step both fighters
  stepFighter(state, state.fighters[0], state.fighters[1], inputs[0]);
  stepFighter(state, state.fighters[1], state.fighters[0], inputs[1]);

  // Body pushbox separation (when both grounded & not dodging/grabbing)
  const f0 = state.fighters[0];
  const f1 = state.fighters[1];
  if (
    f0.grounded &&
    f1.grounded &&
    f0.state !== "dead" &&
    f1.state !== "dead" &&
    f0.state !== "roll_f" &&
    f0.state !== "roll_b" &&
    f1.state !== "roll_f" &&
    f1.state !== "roll_b" &&
    f0.state !== "grabbed" &&
    f1.state !== "grabbed"
  ) {
    const dx = f1.x - f0.x;
    const minDist = 28;
    if (Math.abs(dx) < minDist && Math.abs(f1.y - f0.y) < 40) {
      const push = (minDist - Math.abs(dx)) * 0.28;
      const dir = dx >= 0 ? 1 : -1;
      f0.x -= dir * push;
      f1.x += dir * push;
    }
  }

  // Melee Hitbox vs Hurtbox Resolution (simultaneous check)
  if (state.matchStatus === "playing") {
    for (let attackerIdx = 0; attackerIdx < 2; attackerIdx++) {
      const attacker = state.fighters[attackerIdx as 0 | 1];
      const defender = state.fighters[(1 - attackerIdx) as 0 | 1];
      if (attacker.hitlagFrames > 0 || attacker.moveHitConnected) continue;

      const hbs = getActiveHitboxes(attacker);
      if (hbs.length === 0) continue;

      const hurt = getHurtbox(defender);
      for (const { spec, wx, wy } of hbs) {
        if (circleRectOverlap(wx, wy, spec.radius, hurt.x, hurt.y, hurt.w, hurt.h)) {
          attacker.moveHitConnected = true;
          applyHit(state, attacker.slot, defender, spec, attacker.facing, wx, wy);
          break;
        }
      }
    }

    // Projectiles update & collision
    const remaining = [];
    for (const p of state.projectiles) {
      p.x += p.vx;
      p.y += p.vy;
      p.life--;
      if (p.life <= 0) continue;

      const target = state.fighters[p.owner === 0 ? 1 : 0];
      const hurt = getHurtbox(target);
      if (circleRectOverlap(p.x, p.y, p.radius, hurt.x, hurt.y, hurt.w, hurt.h)) {
        applyHit(
          state,
          p.owner,
          target,
          {
            damage: p.damage,
            baseKnockback: p.baseKnockback,
            knockbackGrowth: p.knockbackGrowth,
            angle: p.angle,
          },
          p.vx >= 0 ? 1 : -1,
          p.x,
          p.y
        );
        continue;
      }
      remaining.push(p);
    }
    state.projectiles = remaining;
  }
}

export function getFighterMoveData(f: FighterState): MoveData | null {
  if (f.state !== "attack" || !f.currentMove) return null;
  return FIGHTERS[f.fighterId].moves[f.currentMove];
}

export function getActiveHitboxesForRender(
  f: FighterState
): Array<{ spec: HitboxSpec; wx: number; wy: number }> {
  return getActiveHitboxes(f);
}
