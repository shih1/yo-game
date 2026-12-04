import {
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
} from "../engine/types";

export class KeyboardPoller {
  private pressed = new Set<string>();
  private attached = false;

  public attach(): void {
    if (this.attached) return;
    this.attached = true;
    window.addEventListener("keydown", this.onDown);
    window.addEventListener("keyup", this.onUp);
    window.addEventListener("blur", this.onBlur);
  }

  public detach(): void {
    if (!this.attached) return;
    this.attached = false;
    window.removeEventListener("keydown", this.onDown);
    window.removeEventListener("keyup", this.onUp);
    window.removeEventListener("blur", this.onBlur);
    this.pressed.clear();
  }

  private onDown = (e: KeyboardEvent): void => {
    if (
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLTextAreaElement
    ) {
      return;
    }
    this.pressed.add(e.code);
    if (
      e.code === "Space" ||
      e.code === "ArrowUp" ||
      e.code === "ArrowDown" ||
      e.code === "ArrowLeft" ||
      e.code === "ArrowRight"
    ) {
      e.preventDefault();
    }
  };

  private onUp = (e: KeyboardEvent): void => {
    this.pressed.delete(e.code);
  };

  private onBlur = (): void => {
    this.pressed.clear();
  };

  /**
   * 1P GameCube-on-QWERTY Layout (Online & Training):
   * Control Stick: W / A / S / D (or Arrows)
   * X / Y (Jump): I or Space (tap = Short Hop, hold = Full Hop)
   * A (Attack): J or Z
   * B (Special): K or X
   * L / R (Shield / Wavedash / L-Cancel / Tech): L or C
   * Z (Grab): U or V
   * Tilt / Walk Mod: Shift
   */
  public readSinglePlayer(): InputBits {
    let b = 0;
    const p = this.pressed;
    if (p.has("KeyA") || p.has("ArrowLeft")) b |= INPUT_LEFT;
    if (p.has("KeyD") || p.has("ArrowRight")) b |= INPUT_RIGHT;
    if (p.has("KeyW") || p.has("ArrowUp")) b |= INPUT_UP;
    if (p.has("KeyS") || p.has("ArrowDown")) b |= INPUT_DOWN;
    if (p.has("Space") || p.has("KeyI")) b |= INPUT_JUMP;
    if (p.has("KeyJ") || p.has("KeyZ")) b |= INPUT_ATTACK;
    if (p.has("KeyK") || p.has("KeyX")) b |= INPUT_SPECIAL;
    if (p.has("KeyL") || p.has("KeyC")) b |= INPUT_SHIELD;
    if (p.has("KeyU") || p.has("KeyV")) b |= INPUT_GRAB;
    if (p.has("ShiftLeft") || p.has("ShiftRight")) b |= INPUT_MOD;
    return b;
  }

  /**
   * Local 2P Split Keyboard:
   * P1: WASD + Space(Jump) + F(Attack) + G(Special) + H(Shield) + R(Grab) + ShiftLeft(Mod)
   * P2: Arrows + Slash/Numpad0(Jump) + KeyJ/Numpad1(Attack) + KeyK/Numpad2(Special) + KeyL/Numpad3(Shield) + KeyU(Grab) + ShiftRight(Mod)
   */
  public readLocal2P(): [InputBits, InputBits] {
    const p = this.pressed;
    let p1 = 0;
    if (p.has("KeyA")) p1 |= INPUT_LEFT;
    if (p.has("KeyD")) p1 |= INPUT_RIGHT;
    if (p.has("KeyW")) p1 |= INPUT_UP;
    if (p.has("KeyS")) p1 |= INPUT_DOWN;
    if (p.has("Space")) p1 |= INPUT_JUMP;
    if (p.has("KeyF")) p1 |= INPUT_ATTACK;
    if (p.has("KeyG")) p1 |= INPUT_SPECIAL;
    if (p.has("KeyH")) p1 |= INPUT_SHIELD;
    if (p.has("KeyR")) p1 |= INPUT_GRAB;
    if (p.has("ShiftLeft")) p1 |= INPUT_MOD;

    let p2 = 0;
    if (p.has("ArrowLeft")) p2 |= INPUT_LEFT;
    if (p.has("ArrowRight")) p2 |= INPUT_RIGHT;
    if (p.has("ArrowUp")) p2 |= INPUT_UP;
    if (p.has("ArrowDown")) p2 |= INPUT_DOWN;
    if (p.has("Slash") || p.has("Numpad0") || p.has("KeyM")) p2 |= INPUT_JUMP;
    if (p.has("KeyJ") || p.has("Numpad1")) p2 |= INPUT_ATTACK;
    if (p.has("KeyK") || p.has("Numpad2")) p2 |= INPUT_SPECIAL;
    if (p.has("KeyL") || p.has("Numpad3")) p2 |= INPUT_SHIELD;
    if (p.has("KeyU") || p.has("Numpad4")) p2 |= INPUT_GRAB;
    if (p.has("ShiftRight")) p2 |= INPUT_MOD;

    return [p1, p2];
  }
}
