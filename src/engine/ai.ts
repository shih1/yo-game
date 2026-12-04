import { STAGES } from "./stages";
import {
  GameState,
  INPUT_ATTACK,
  INPUT_DOWN,
  INPUT_JUMP,
  INPUT_LEFT,
  INPUT_RIGHT,
  INPUT_SHIELD,
  INPUT_SPECIAL,
  INPUT_UP,
  InputBits,
} from "./types";

export type DummyMode = "stand" | "shield" | "jump" | "recover" | "spar";

export function computeDummyInput(
  state: GameState,
  slot: 0 | 1,
  mode: DummyMode
): InputBits {
  const f = state.fighters[slot];
  const opp = state.fighters[slot === 0 ? 1 : 0];
  const stage = STAGES[state.stageId];

  if (mode === "stand") return 0;
  if (mode === "shield") return INPUT_SHIELD;
  if (mode === "jump") {
    return state.frame % 45 === 0 ? INPUT_JUMP : 0;
  }

  // Recovery helper (used by both 'recover' and 'spar')
  const offstageLeft = f.x < stage.mainFloor.x + 15;
  const offstageRight = f.x > stage.mainFloor.x + stage.mainFloor.width - 15;
  if (offstageLeft || offstageRight) {
    let bits: InputBits = offstageLeft ? INPUT_RIGHT : INPUT_LEFT;
    if (f.y > stage.mainFloor.y - 10) {
      if (f.jumpsUsed < 2 && state.frame % 6 === 0) {
        bits |= INPUT_JUMP;
      } else if (f.vy > 2) {
        bits |= INPUT_UP | INPUT_SPECIAL;
      }
    }
    return bits;
  }

  if (mode === "recover") return 0;

  // 'spar' mode: active fighting dummy
  let bits: InputBits = 0;
  const dx = opp.x - f.x;
  const dy = opp.y - f.y;
  const dist = Math.hypot(dx, dy);

  if (f.state === "ledge_hang") {
    return INPUT_JUMP;
  }

  if (Math.abs(dx) > 75) {
    bits |= dx > 0 ? INPUT_RIGHT : INPUT_LEFT;
  }

  if (dy < -70 && f.grounded && state.frame % 24 === 0) {
    bits |= INPUT_JUMP;
  }

  if (dist < 85 && state.frame % 18 === 0) {
    bits |= INPUT_ATTACK;
    if (dx > 0) bits |= INPUT_RIGHT;
    else bits |= INPUT_LEFT;
  } else if (dist < 110 && opp.state === "attack" && f.grounded && state.frame % 3 === 0) {
    bits |= INPUT_SHIELD;
  } else if (!f.grounded && f.vy > 0 && dy > 20 && state.frame % 20 === 0) {
    bits |= INPUT_DOWN | INPUT_ATTACK;
  }

  return bits;
}
