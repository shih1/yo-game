import { cloneGameState, createGameState, stepGame } from "./simulation";
import { FighterId, GameEvent, GameState, InputBits, StageId } from "./types";

const MAX_ROLLBACK_FRAMES = 24;
const SNAPSHOT_BUFFER_SIZE = 32;

export interface RollbackStats {
  rollbackCount: number;
  maxRollbackDepth: number;
  remoteFrame: number;
  localFrame: number;
  frameAdvantage: number;
}

export class RollbackSession {
  public state: GameState;
  public localSlot: 0 | 1;
  public inputDelay: number;

  private snapshots: Map<number, GameState> = new Map();
  private localInputs: Map<number, InputBits> = new Map();
  private remoteInputs: Map<number, InputBits> = new Map();
  private confirmedRemoteFrame = -1;
  private lastConfirmedRemoteInput: InputBits = 0;

  public stats: RollbackStats = {
    rollbackCount: 0,
    maxRollbackDepth: 0,
    remoteFrame: 0,
    localFrame: 0,
    frameAdvantage: 0,
  };

  constructor(
    p1Fighter: FighterId,
    p2Fighter: FighterId,
    stageId: StageId,
    localSlot: 0 | 1,
    inputDelay = 1
  ) {
    this.state = createGameState(p1Fighter, p2Fighter, stageId, false);
    this.localSlot = localSlot;
    this.inputDelay = inputDelay;
    this.snapshots.set(0, cloneGameState(this.state));
    // Seed initial delay frames with neutral input
    for (let f = 0; f < inputDelay; f++) {
      this.localInputs.set(f, 0);
      this.remoteInputs.set(f, 0);
    }
  }

  /**
   * Queue local input for (currentFrame + inputDelay) and return the packet to send over WebSocket.
   */
  public recordLocalInput(input: InputBits): { frame: number; input: InputBits } {
    const targetFrame = this.state.frame + this.inputDelay;
    this.localInputs.set(targetFrame, input);
    return { frame: targetFrame, input };
  }

  /**
   * Receive authoritative input from the remote player.
   * Triggers deterministic rewind + resimulation if prediction differed!
   */
  public receiveRemoteInput(frame: number, input: InputBits): void {
    const prev = this.remoteInputs.get(frame);
    const hadPrediction = prev !== undefined;
    this.remoteInputs.set(frame, input);

    if (frame > this.confirmedRemoteFrame) {
      this.confirmedRemoteFrame = frame;
      this.lastConfirmedRemoteInput = input;
    }
    this.stats.remoteFrame = this.confirmedRemoteFrame;

    // If this frame was already simulated with a different predicted input, rollback!
    if (frame < this.state.frame && (!hadPrediction || prev !== input)) {
      const targetCurrentFrame = this.state.frame;
      const depth = targetCurrentFrame - frame;
      if (depth > MAX_ROLLBACK_FRAMES) {
        return; // Too old to rollback cleanly
      }

      const snap = this.snapshots.get(frame);
      if (!snap) return;

      this.stats.rollbackCount++;
      if (depth > this.stats.maxRollbackDepth) {
        this.stats.maxRollbackDepth = depth;
      }

      // Rewind to snapshot at `frame` and deterministically replay up to `targetCurrentFrame`
      this.state = cloneGameState(snap);
      while (this.state.frame < targetCurrentFrame) {
        const f = this.state.frame;
        const pInputs = this.getInputsForFrame(f);
        this.snapshots.set(f, cloneGameState(this.state));
        stepGame(this.state, pInputs);
      }
    }
  }

  /**
   * Advance the simulation by 1 fixed frame (returns GameEvents for VFX/Audio).
   */
  public advanceFrame(): GameEvent[] {
    const f = this.state.frame;

    // Save snapshot before stepping
    this.snapshots.set(f, cloneGameState(this.state));
    // Prune old snapshots & input history
    const pruneBefore = f - SNAPSHOT_BUFFER_SIZE;
    if (pruneBefore >= 0) {
      this.snapshots.delete(pruneBefore);
      this.localInputs.delete(pruneBefore);
      this.remoteInputs.delete(pruneBefore);
    }

    const inputs = this.getInputsForFrame(f);
    stepGame(this.state, inputs);

    this.stats.localFrame = this.state.frame;
    this.stats.frameAdvantage = this.state.frame - this.confirmedRemoteFrame;

    return this.state.events;
  }

  /**
   * True if we are too far ahead of the remote player and should stall 1 frame to stay synced.
   */
  public shouldStall(): boolean {
    if (this.state.frame < 10) return false;
    return this.state.frame - this.confirmedRemoteFrame > 10;
  }

  private getInputsForFrame(frame: number): [InputBits, InputBits] {
    const localIn = this.localInputs.get(frame) ?? 0;
    let remoteIn = this.remoteInputs.get(frame);
    if (remoteIn === undefined) {
      // Predict by repeating last confirmed remote input
      remoteIn = this.lastConfirmedRemoteInput;
      this.remoteInputs.set(frame, remoteIn);
    }
    return this.localSlot === 0 ? [localIn, remoteIn] : [remoteIn, localIn];
  }
}
