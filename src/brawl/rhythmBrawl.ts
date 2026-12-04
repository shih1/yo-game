import { arcadeSfx } from "../audio/sfx";
import { Difficulty } from "../ddr/chartGenerator";
import { Judgment } from "../ddr/ddrGame";
import { ParsedMidi } from "../ddr/midiParser";
import { MidiSynthPlayer } from "../ddr/midiSynth";
import { FIGHTERS } from "../engine/fighters";
import { FighterId } from "../engine/types";
import { FlyingEnemy, generateBrawlWaves, LaneHeight } from "./midiStemSplitter";

export interface BrawlPlayerStats {
  roleLabel: string;
  fighterId: FighterId;
  score: number;
  combo: number;
  maxCombo: number;
  counts: Record<Judgment, number>;
  // Real Melee platformer physics
  x: number;
  y: number;
  vx: number;
  vy: number;
  grounded: boolean;
  onPlatform: number; // -1 = floor, 0..2 = platform
  jumpsUsed: number;
  dropThroughTimer: number;
  facing: 1 | -1;
  attackKind: "none" | "a_side" | "a_up" | "a_down" | "b_special";
  attackTimer: number;
  specialCooldown: number;
  dashCooldown: number;
  afterimages: Array<{ x: number; y: number; alpha: number; color: string }>;
  lastJudgment: { text: string; color: string; timer: number } | null;
}

export interface BrawlResult {
  twoPlayer: boolean;
  teamScore: number;
  teamMaxCombo: number;
  nexusHp: number;
  failed: boolean;
  players: BrawlPlayerStats[];
}

interface BrawlParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  kind: "spark" | "ring";
}

interface StagePlat {
  x: number;
  y: number;
  w: number;
}

const WINDOWS = {
  MARVELOUS: 0.045,
  PERFECT: 0.08,
  GREAT: 0.115,
  GOOD: 0.145,
};

const BREACH_TRAVEL_SEC = 0.3;

export class RhythmBrawlEngine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private synth = new MidiSynthPlayer();

  private twoPlayer = false;
  private songTitle = "";
  private songDuration = 60;
  private travelTime = 1.65; // seconds from stage edge to Beat Barrier
  private enemies: FlyingEnemy[] = [];
  private particles: BrawlParticle[] = [];
  private players: BrawlPlayerStats[] = [];
  private pressed = new Set<string>();

  // Central Nexus Core & Barrier flash state
  private nexusHp = 100;
  private nexusHitFlash = 0;
  private leftBarrierFlash = 0;
  private rightBarrierFlash = 0;

  private teamCombo = 0;
  private teamMaxCombo = 0;
  private shakeTimer = 0;
  private finished = false;
  private failed = false;
  private running = false;
  private rafId: number | null = null;

  public onFinish?: (result: BrawlResult) => void;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2D context unavailable");
    this.ctx = ctx;
  }

  private getStageGeometry(): {
    floorY: number;
    floorLeft: number;
    floorRight: number;
    nexusX: number;
    nexusY: number;
    leftBarrierX: number;
    rightBarrierX: number;
    platforms: StagePlat[];
  } {
    const w = this.canvas.width;
    const h = this.canvas.height;
    const floorY = h * 0.8;
    const floorW = Math.min(980, w * 0.88);
    const floorLeft = (w - floorW) / 2;
    const floorRight = floorLeft + floorW;
    const platW = Math.min(200, floorW * 0.22);
    const barrierOffset = Math.min(185, floorW * 0.2);

    return {
      floorY,
      floorLeft,
      floorRight,
      nexusX: w / 2,
      nexusY: floorY - 56,
      leftBarrierX: w / 2 - barrierOffset,
      rightBarrierX: w / 2 + barrierOffset,
      platforms: [
        // Left platform (straddles Left Beat Barrier!)
        { x: w / 2 - barrierOffset - platW * 0.55, y: floorY - 125, w: platW },
        // Right platform (straddles Right Beat Barrier!)
        { x: w / 2 + barrierOffset - platW * 0.45, y: floorY - 125, w: platW },
        // Top center platform
        { x: w / 2 - platW * 0.75, y: floorY - 245, w: platW * 1.5 },
      ],
    };
  }

  private getHeightY(height: LaneHeight): number {
    const g = this.getStageGeometry();
    if (height === "high") return g.platforms[2].y - 36;
    if (height === "mid") return g.platforms[0].y - 36;
    return g.floorY - 40;
  }

  private createPlayerStats(
    roleLabel: string,
    fighterId: FighterId,
    x: number,
    y: number,
    facing: 1 | -1
  ): BrawlPlayerStats {
    return {
      roleLabel,
      fighterId,
      score: 0,
      combo: 0,
      maxCombo: 0,
      counts: { MARVELOUS: 0, PERFECT: 0, GREAT: 0, GOOD: 0, MISS: 0 },
      x,
      y,
      vx: 0,
      vy: 0,
      grounded: true,
      onPlatform: -1,
      jumpsUsed: 0,
      dropThroughTimer: 0,
      facing,
      attackKind: "none",
      attackTimer: 0,
      specialCooldown: 0,
      dashCooldown: 0,
      afterimages: [],
      lastJudgment: null,
    };
  }

  public start(
    midi: ParsedMidi,
    title: string,
    difficulty: Difficulty,
    twoPlayer: boolean,
    p1Fighter: FighterId,
    p2Fighter: FighterId
  ): void {
    this.stop();
    this.twoPlayer = twoPlayer;
    this.songTitle = title;
    this.travelTime = difficulty === "easy" ? 2.0 : difficulty === "normal" ? 1.6 : 1.25;

    const waves = generateBrawlWaves(midi, difficulty, twoPlayer, 95);
    this.enemies = [...waves.p1Drums, ...waves.p2Melody];
    this.songDuration = waves.duration;
    this.particles = [];
    this.pressed.clear();
    this.nexusHp = 100;
    this.nexusHitFlash = 0;
    this.leftBarrierFlash = 0;
    this.rightBarrierFlash = 0;
    this.teamCombo = 0;
    this.teamMaxCombo = 0;
    this.shakeTimer = 0;
    this.finished = false;
    this.failed = false;

    const g = this.getStageGeometry();

    // LEFT = P1 (DRUMS), RIGHT = P2 (MELODY)!
    this.players = twoPlayer
      ? [
          this.createPlayerStats("P1 · DRUMS (LEFT)", p1Fighter, g.leftBarrierX, g.floorY, -1),
          this.createPlayerStats("P2 · MELODY (RIGHT)", p2Fighter, g.rightBarrierX, g.floorY, 1),
        ]
      : [this.createPlayerStats("P1 · NEXUS GUARD", p1Fighter, g.nexusX, g.floorY, 1)];

    this.running = true;
    this.synth.start(midi, 95);
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    this.loop();
  }

  public stop(): void {
    this.running = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.synth.stop();
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    this.pressed.clear();
  }

  private onKeyUp = (e: KeyboardEvent): void => {
    this.pressed.delete(e.code);
  };

  /**
   * GameCube Controller Mapped onto QWERTY:
   * 1P Solo:
   *   Stick: WASD · Jump [X/Y]: I / Space · Attack [A]: J · Special [B]: K · Dash [L]: L
   * 2P Co-op:
   *   P1 (LEFT / DRUMS):  WASD + Space(Jump) + F[A] + G[B] + H[L]
   *   P2 (RIGHT / MELODY): Arrows + I/M(Jump) + J[A] + K[B] + L[L]
   */
  private onKeyDown = (e: KeyboardEvent): void => {
    if (
      e.code === "Space" ||
      e.code === "ArrowUp" ||
      e.code === "ArrowDown" ||
      e.code === "ArrowLeft" ||
      e.code === "ArrowRight"
    ) {
      e.preventDefault();
    }
    if (e.repeat) return;
    this.pressed.add(e.code);

    if (this.finished || this.failed) return;

    if (!this.twoPlayer) {
      if (e.code === "Space" || e.code === "KeyI") this.tryJump(0);
      else if (e.code === "KeyS") this.tryDropOrFastFall(0);
      else if (e.code === "KeyJ" || e.code === "KeyZ") this.performAttackA(0);
      else if (e.code === "KeyK" || e.code === "KeyX") this.performSpecialB(0);
      else if (e.code === "KeyL" || e.code === "KeyC") this.performDashL(0);
    } else {
      // P1 (LEFT · DRUMS)
      if (e.code === "Space") this.tryJump(0);
      else if (e.code === "KeyS") this.tryDropOrFastFall(0);
      else if (e.code === "KeyF") this.performAttackA(0);
      else if (e.code === "KeyG") this.performSpecialB(0);
      else if (e.code === "KeyH") this.performDashL(0);

      // P2 (RIGHT · MELODY)
      if (e.code === "KeyI" || e.code === "KeyM") this.tryJump(1);
      else if (e.code === "ArrowDown") this.tryDropOrFastFall(1);
      else if (e.code === "KeyJ") this.performAttackA(1);
      else if (e.code === "KeyK") this.performSpecialB(1);
      else if (e.code === "KeyL") this.performDashL(1);
    }
  };

  private getStickDir(slot: 0 | 1): { x: number; y: number } {
    if (slot === 0) {
      return {
        x: (this.pressed.has("KeyD") ? 1 : 0) - (this.pressed.has("KeyA") ? 1 : 0),
        y: (this.pressed.has("KeyS") ? 1 : 0) - (this.pressed.has("KeyW") ? 1 : 0),
      };
    }
    return {
      x: (this.pressed.has("ArrowRight") ? 1 : 0) - (this.pressed.has("ArrowLeft") ? 1 : 0),
      y: (this.pressed.has("ArrowDown") ? 1 : 0) - (this.pressed.has("ArrowUp") ? 1 : 0),
    };
  }

  private tryJump(slot: 0 | 1): void {
    const p = this.players[slot];
    if (!p || p.jumpsUsed >= 2) return;
    p.vy = p.jumpsUsed === 0 ? -15.8 : -14.2;
    p.grounded = false;
    p.onPlatform = -1;
    p.jumpsUsed++;
    arcadeSfx.playTone(230, 460, 0.055, "sine", 0.07);
  }

  private tryDropOrFastFall(slot: 0 | 1): void {
    const p = this.players[slot];
    if (!p) return;
    if (p.grounded && p.onPlatform >= 0) {
      p.dropThroughTimer = 14;
      p.grounded = false;
      p.onPlatform = -1;
      p.y += 6;
      p.vy = 4.5;
    } else if (!p.grounded && p.vy >= -2) {
      p.vy = 15.0;
    }
  }

  private performDashL(slot: 0 | 1): void {
    const p = this.players[slot];
    if (!p || p.dashCooldown > 0) return;
    const stick = this.getStickDir(slot);
    const dir = stick.x !== 0 ? stick.x : p.facing;
    p.facing = dir > 0 ? 1 : -1;
    p.afterimages.push({ x: p.x, y: p.y, alpha: 0.85, color: FIGHTERS[p.fighterId].accentColor });
    p.vx = p.facing * 20;
    p.dashCooldown = 16;
    arcadeSfx.playNoise(0.06, 1700, 0.11);
  }

  /**
   * GameCube [A] Button — Precision On-Beat Strike at the Beat Barrier!
   */
  private performAttackA(slot: 0 | 1): void {
    const p = this.players[slot];
    if (!p) return;
    const stick = this.getStickDir(slot);
    if (stick.x !== 0) p.facing = stick.x > 0 ? 1 : -1;

    p.attackKind = stick.y < 0 ? "a_up" : stick.y > 0 ? "a_down" : "a_side";
    p.attackTimer = 13;

    const now = this.synth.getSongTime();
    let best: FlyingEnemy | null = null;
    let bestDiff = Infinity;

    for (const en of this.enemies) {
      if (en.state !== "approaching") continue;
      const diff = Math.abs(en.hitTime - now);
      if (diff > WINDOWS.GOOD) continue;
      // Player must be within generous Melee strike reach of the enemy at the Barrier!
      const dist = Math.hypot(en.x - p.x, en.y - (p.y - 38));
      if (dist <= 185 && diff < bestDiff) {
        best = en;
        bestDiff = diff;
      }
    }

    if (best) {
      this.smashEnemy(slot, best, bestDiff, false);
    } else {
      arcadeSfx.playNoise(0.04, 2200, 0.07);
    }
  }

  /**
   * GameCube [B] Button — Melee Special Shockwave (clears nearby on-beat enemies at the Barrier!)
   */
  private performSpecialB(slot: 0 | 1): void {
    const p = this.players[slot];
    if (!p || p.specialCooldown > 0) return;

    p.attackKind = "b_special";
    p.attackTimer = 18;
    p.specialCooldown = 34;

    const attr = FIGHTERS[p.fighterId];
    const cx = p.x;
    const cy = p.y - 38;
    const radius = 215;

    this.particles.push({
      x: cx,
      y: cy,
      vx: 0,
      vy: 0,
      life: 18,
      maxLife: 18,
      size: radius * 0.85,
      color: attr.accentColor,
      kind: "ring",
    });

    if (p.fighterId === "blitz") {
      arcadeSfx.playTone(1480, 2240, 0.06, "square", 0.14);
    } else {
      arcadeSfx.playTone(420, 140, 0.12, "sawtooth", 0.14);
    }

    const now = this.synth.getSongTime();
    for (const en of this.enemies) {
      if (en.state !== "approaching") continue;
      const diff = Math.abs(en.hitTime - now);
      if (diff > WINDOWS.GOOD * 1.25) continue;
      const dist = Math.hypot(en.x - cx, en.y - cy);
      if (dist <= radius) {
        this.smashEnemy(slot, en, diff, true);
      }
    }
  }

  private smashEnemy(slot: 0 | 1, en: FlyingEnemy, timeDiff: number, isSpecial: boolean): void {
    const p = this.players[slot];
    const attr = FIGHTERS[p.fighterId];

    en.state = "launched";
    en.vx = en.side * (isSpecial ? 22 : 18) + (Math.random() - 0.5) * 4;
    en.vy = -12 - Math.random() * 6;
    en.vrot = en.side * 0.36;

    if (en.side < 0) this.leftBarrierFlash = 10;
    else this.rightBarrierFlash = 10;

    p.afterimages.push({ x: p.x, y: p.y, alpha: 0.65, color: attr.accentColor });
    if (!p.grounded && p.vy > 0) p.vy = -3.5;

    let j: Judgment;
    let pts: number;
    let color: string;
    if (timeDiff <= WINDOWS.MARVELOUS) {
      j = "MARVELOUS";
      pts = 300;
      color = "#00e5ff";
    } else if (timeDiff <= WINDOWS.PERFECT) {
      j = "PERFECT";
      pts = 200;
      color = "#ffe066";
    } else if (timeDiff <= WINDOWS.GREAT) {
      j = "GREAT";
      pts = 100;
      color = "#22c55e";
    } else {
      j = "GOOD";
      pts = 50;
      color = "#a855f7";
    }

    p.counts[j]++;
    p.combo++;
    if (p.combo > p.maxCombo) p.maxCombo = p.combo;
    this.teamCombo++;
    if (this.teamCombo > this.teamMaxCombo) this.teamMaxCombo = this.teamCombo;
    p.score += pts + Math.min(180, this.teamCombo * 5);
    p.lastJudgment = { text: isSpecial ? `SPECIAL ${j}` : j, color, timer: 26 };
    this.shakeTimer = j === "MARVELOUS" || isSpecial ? 6 : 3;

    arcadeSfx.playHit(j === "MARVELOUS" || j === "PERFECT", isSpecial ? 14 : 10);

    const sparkColor = en.role === "drums" ? "#ffaa00" : "#00e5ff";
    this.particles.push({
      x: en.x,
      y: en.y,
      vx: 0,
      vy: 0,
      life: 14,
      maxLife: 14,
      size: 56,
      color: sparkColor,
      kind: "ring",
    });
    for (let i = 0; i < 10; i++) {
      const ang = (Math.PI * 2 * i) / 10 + (Math.random() - 0.5) * 0.3;
      const spd = 5 + Math.random() * 8;
      this.particles.push({
        x: en.x,
        y: en.y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        life: 14,
        maxLife: 14,
        size: 4,
        color: i % 2 === 0 ? "#ffffff" : sparkColor,
        kind: "spark",
      });
    }
  }

  private stepPlayerPhysics(): void {
    const g = this.getStageGeometry();

    for (let slot = 0; slot < this.players.length; slot++) {
      const p = this.players[slot];
      const stick = this.getStickDir(slot as 0 | 1);

      if (p.dropThroughTimer > 0) p.dropThroughTimer--;
      if (p.attackTimer > 0) p.attackTimer--;
      if (p.specialCooldown > 0) p.specialCooldown--;
      if (p.dashCooldown > 0) p.dashCooldown--;
      if (p.lastJudgment && p.lastJudgment.timer > 0) p.lastJudgment.timer--;

      for (let i = p.afterimages.length - 1; i >= 0; i--) {
        p.afterimages[i].alpha -= 0.08;
        if (p.afterimages[i].alpha <= 0) p.afterimages.splice(i, 1);
      }

      const speed = p.grounded ? 9.8 : 8.0;
      if (stick.x !== 0) {
        p.vx += (stick.x * speed - p.vx) * (p.grounded ? 0.36 : 0.22);
        if (p.attackTimer === 0) p.facing = stick.x > 0 ? 1 : -1;
      } else {
        p.vx *= p.grounded ? 0.78 : 0.92;
        if (Math.abs(p.vx) < 0.1) p.vx = 0;
      }

      const prevY = p.y;
      if (!p.grounded) {
        p.vy = Math.min(15.5, p.vy + 0.68);
      }

      p.x += p.vx;
      p.y += p.vy;

      p.x = Math.max(g.floorLeft + 24, Math.min(g.floorRight - 24, p.x));

      if (p.grounded && p.onPlatform >= 0) {
        const plat = g.platforms[p.onPlatform];
        if (p.x < plat.x || p.x > plat.x + plat.w) {
          p.grounded = false;
          p.onPlatform = -1;
        }
      }

      if (!p.grounded && p.vy >= 0) {
        if (p.y >= g.floorY) {
          p.y = g.floorY;
          p.vy = 0;
          p.grounded = true;
          p.onPlatform = -1;
          p.jumpsUsed = 0;
        } else if (p.dropThroughTimer === 0) {
          for (let i = 0; i < g.platforms.length; i++) {
            const plat = g.platforms[i];
            if (p.x >= plat.x && p.x <= plat.x + plat.w && prevY <= plat.y + 6 && p.y >= plat.y) {
              p.y = plat.y;
              p.vy = 0;
              p.grounded = true;
              p.onPlatform = i;
              p.jumpsUsed = 0;
              break;
            }
          }
        }
      }
    }
  }

  private loop = (): void => {
    if (!this.running) return;
    this.update();
    this.render();
    this.rafId = requestAnimationFrame(this.loop);
  };

  private update(): void {
    const now = this.synth.getSongTime();
    const g = this.getStageGeometry();

    if (this.shakeTimer > 0) this.shakeTimer--;
    if (this.nexusHitFlash > 0) this.nexusHitFlash--;
    if (this.leftBarrierFlash > 0) this.leftBarrierFlash--;
    if (this.rightBarrierFlash > 0) this.rightBarrierFlash--;
    this.stepPlayerPhysics();

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.x += pt.vx;
      pt.y += pt.vy;
      pt.vx *= 0.91;
      pt.vy *= 0.91;
      pt.life--;
      if (pt.life <= 0) this.particles.splice(i, 1);
    }

    if (this.finished || this.failed) return;

    const w = this.canvas.width;

    // Enemies fly from stage edges to the BEAT BARRIER at exact hitTime!
    // If missed past the Barrier window, they breach through and slam into the Nexus!
    for (const en of this.enemies) {
      const barrierX = en.side < 0 ? g.leftBarrierX : g.rightBarrierX;
      const laneY = this.getHeightY(en.height);

      if (en.state === "approaching") {
        const dt = en.hitTime - now;
        if (dt < -WINDOWS.GOOD) {
          // Missed at the Beat Barrier -> BREACHED!
          en.state = "breached";
          const p = this.players[en.owner];
          if (p) {
            p.counts.MISS++;
            p.combo = 0;
            p.lastJudgment = { text: "BREACH!", color: "#ef4444", timer: 22 };
          }
          this.teamCombo = 0;
          this.synth.playHitTick("miss");
        } else if (dt <= this.travelTime) {
          const progress = 1 - dt / this.travelTime;
          const startX = en.side < 0 ? -36 : w + 36;
          en.x = startX + (barrierX - startX) * progress;
          en.y = laneY;
        }
      } else if (en.state === "breached") {
        // Dash from Beat Barrier straight into Nexus Core!
        const elapsedSinceBreach = now - (en.hitTime + WINDOWS.GOOD);
        const t = Math.min(1, elapsedSinceBreach / BREACH_TRAVEL_SEC);
        en.x = barrierX + (g.nexusX - barrierX) * t;
        en.y = laneY + (g.nexusY - laneY) * t;

        if (t >= 1) {
          en.state = "hit_nexus";
          this.nexusHp = Math.max(0, this.nexusHp - (en.isHeavy ? 6 : 4));
          this.nexusHitFlash = 16;
          this.shakeTimer = 8;
          this.particles.push({
            x: g.nexusX,
            y: g.nexusY,
            vx: 0,
            vy: 0,
            life: 16,
            maxLife: 16,
            size: 70,
            color: "#ef4444",
            kind: "ring",
          });
        }
      } else if (en.state === "launched") {
        en.x += en.vx;
        en.y += en.vy;
        en.vy += 0.55;
        en.rot += en.vrot;
        en.alpha = Math.max(0, en.alpha - 0.032);
      }
    }

    if (this.nexusHp <= 0) {
      this.failed = true;
      this.synth.stop();
      this.emitFinish();
      return;
    }

    if (now >= this.songDuration) {
      this.finished = true;
      this.synth.stop();
      this.emitFinish();
    }
  }

  private emitFinish(): void {
    const teamScore = this.players.reduce((s, p) => s + p.score, 0);
    this.onFinish?.({
      twoPlayer: this.twoPlayer,
      teamScore,
      teamMaxCombo: this.teamMaxCombo,
      nexusHp: this.nexusHp,
      failed: this.failed,
      players: this.players,
    });
  }

  private render(): void {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const now = this.synth.getSongTime();
    const g = this.getStageGeometry();

    const shakeX = this.shakeTimer > 0 ? (Math.random() - 0.5) * 9 : 0;
    const shakeY = this.shakeTimer > 0 ? (Math.random() - 0.5) * 9 : 0;

    // 1. Clean Stickman Fighter Dojo Backdrop
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, "#090a12");
    grad.addColorStop(0.6, "#1b0d18");
    grad.addColorStop(1, "#2b0c16");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    ctx.save();
    ctx.translate(shakeX, shakeY);

    // Silhouetted dojo mountains
    ctx.fillStyle = "#11080f";
    ctx.beginPath();
    ctx.moveTo(0, h);
    ctx.lineTo(0, h * 0.7);
    ctx.lineTo(w * 0.16, h * 0.56);
    ctx.lineTo(w * 0.34, h * 0.68);
    ctx.lineTo(w * 0.5, h * 0.58);
    ctx.lineTo(w * 0.68, h * 0.69);
    ctx.lineTo(w * 0.85, h * 0.55);
    ctx.lineTo(w, h * 0.66);
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fill();

    // 2. Glowing BEAT BARRIER Walls (LEFT = K/S/H DRUMS, RIGHT = M MELODY!)
    this.drawBeatBarrier(ctx, g.leftBarrierX, g.floorY, "#ffaa00", "DRUMS (K · S · H)", ["K", "S", "H"], this.leftBarrierFlash > 0);
    this.drawBeatBarrier(ctx, g.rightBarrierX, g.floorY, "#00e5ff", "MELODY (M)", ["M", "M", "M"], this.rightBarrierFlash > 0);

    // 3. Stage Main Floor & 3 Drop-Through Battlefield Platforms
    ctx.fillStyle = "#0b0c14";
    ctx.fillRect(g.floorLeft, g.floorY, g.floorRight - g.floorLeft, 24);
    ctx.shadowColor = "#ff2a4b";
    ctx.shadowBlur = 14;
    ctx.fillStyle = "#ff2a4b";
    ctx.fillRect(g.floorLeft, g.floorY, g.floorRight - g.floorLeft, 4);
    ctx.shadowBlur = 0;

    for (const plat of g.platforms) {
      ctx.fillStyle = "rgba(18, 22, 36, 0.92)";
      ctx.fillRect(plat.x, plat.y, plat.w, 10);
      ctx.shadowColor = "#00e5ff";
      ctx.shadowBlur = 8;
      ctx.fillStyle = "#00e5ff";
      ctx.fillRect(plat.x, plat.y, plat.w, 3);
      ctx.shadowBlur = 0;
    }

    // 4. Central NEXUS CORE
    this.drawNexusCore(ctx, g.nexusX, g.nexusY, now);

    // 5. Enemies converging on the Beat Barrier (flashing bright white right on center overlap!)
    for (const en of this.enemies) {
      if (en.state === "hit_nexus" || en.alpha <= 0.02) continue;
      if (en.state === "approaching" && en.hitTime - now > this.travelTime) continue;
      const inBeatWindow = en.state === "approaching" && Math.abs(en.hitTime - now) <= WINDOWS.PERFECT;
      this.drawFlyingEnemy(ctx, en, inBeatWindow);
    }

    // 6. Players
    for (const p of this.players) {
      for (const ai of p.afterimages) {
        ctx.save();
        ctx.globalAlpha = ai.alpha * 0.45;
        ctx.fillStyle = ai.color;
        ctx.beginPath();
        ctx.arc(ai.x, ai.y - 36, 20, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      this.drawHeroStickman(ctx, p, now);

      if (p.lastJudgment && p.lastJudgment.timer > 0) {
        ctx.save();
        ctx.textAlign = "center";
        ctx.font = "900 22px system-ui, sans-serif";
        ctx.fillStyle = p.lastJudgment.color;
        ctx.shadowColor = p.lastJudgment.color;
        ctx.shadowBlur = 10;
        ctx.fillText(p.lastJudgment.text, p.x, p.y - 96);
        ctx.restore();
      }
    }

    // 7. Hitsparks & Shockwaves
    for (const pt of this.particles) {
      const a = Math.max(0, pt.life / pt.maxLife);
      ctx.save();
      ctx.globalAlpha = a;
      if (pt.kind === "ring") {
        ctx.strokeStyle = pt.color;
        ctx.lineWidth = 4 * a;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.size * (0.3 + (1 - a) * 0.9), 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.fillStyle = pt.color;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.size * a, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    ctx.restore();

    // 8. HUD
    this.drawHud(ctx, now);
  }

  private drawBeatBarrier(
    ctx: CanvasRenderingContext2D,
    x: number,
    floorY: number,
    color: string,
    label: string,
    nodeLabels: [string, string, string],
    flashing: boolean
  ): void {
    const topY = floorY - 310;
    ctx.save();

    // Vertical glowing energy barrier band (the exact Beat Hit Zone!)
    ctx.fillStyle = flashing ? `${color}44` : `${color}16`;
    ctx.fillRect(x - 14, topY, 28, floorY - topY);

    ctx.shadowColor = color;
    ctx.shadowBlur = flashing ? 20 : 10;
    ctx.strokeStyle = flashing ? "#ffffff" : color;
    ctx.lineWidth = flashing ? 4 : 2.5;
    ctx.beginPath();
    ctx.moveTo(x, topY);
    ctx.lineTo(x, floorY);
    ctx.stroke();
    ctx.shadowBlur = 0;

    // 3 Target Beat Nodes along the Barrier (Floor, Mid, High)
    const nodeYs = [this.getHeightY("floor"), this.getHeightY("mid"), this.getHeightY("high")];
    for (let i = 0; i < 3; i++) {
      const ny = nodeYs[i];
      ctx.fillStyle = "rgba(8, 9, 16, 0.78)";
      ctx.strokeStyle = flashing ? "#ffffff" : `${color}cc`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, ny, 19, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = `${color}88`;
      ctx.font = "900 13px ui-monospace, monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(nodeLabels[i], x, ny + 1);
    }

    // Top label
    ctx.fillStyle = color;
    ctx.font = "900 11px ui-monospace, monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.fillText(label, x, topY - 10);

    ctx.restore();
  }

  private drawNexusCore(ctx: CanvasRenderingContext2D, x: number, y: number, now: number): void {
    const hurt = this.nexusHitFlash > 0 && this.nexusHitFlash % 4 < 2;
    const pulse = 1 + Math.sin(now * 6) * 0.06;
    const coreColor = hurt ? "#ef4444" : this.nexusHp > 35 ? "#00e5ff" : "#ffaa00";

    ctx.save();
    ctx.translate(x, y);

    ctx.save();
    ctx.rotate(now * 0.9);
    ctx.strokeStyle = `${coreColor}88`;
    ctx.lineWidth = 3;
    ctx.setLineDash([14, 10]);
    ctx.beginPath();
    ctx.arc(0, 0, 44 * pulse, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    ctx.shadowColor = coreColor;
    ctx.shadowBlur = 22;
    ctx.fillStyle = coreColor;
    ctx.beginPath();
    ctx.moveTo(0, -34 * pulse);
    ctx.lineTo(24 * pulse, 0);
    ctx.lineTo(0, 34 * pulse);
    ctx.lineTo(-24 * pulse, 0);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.moveTo(0, -18 * pulse);
    ctx.lineTo(11 * pulse, 0);
    ctx.lineTo(0, 18 * pulse);
    ctx.lineTo(-11 * pulse, 0);
    ctx.closePath();
    ctx.fill();
    ctx.shadowBlur = 0;

    ctx.fillStyle = "#ffffff";
    ctx.font = "900 11px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(`NEXUS ${Math.ceil(this.nexusHp)}%`, 0, -48);

    ctx.restore();
  }

  private drawHeroStickman(ctx: CanvasRenderingContext2D, p: BrawlPlayerStats, now: number): void {
    const attr = FIGHTERS[p.fighterId];
    const dir = p.facing;

    ctx.save();
    ctx.translate(p.x, p.y);

    const rimColor = attr.accentColor;

    if (p.grounded) {
      ctx.fillStyle = "rgba(0,0,0,0.45)";
      ctx.beginPath();
      ctx.ellipse(0, 3, 22, 5, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    const moving = Math.abs(p.vx) > 1.2;
    const legSwing = moving && p.grounded ? Math.sin(now * 24) * 14 : !p.grounded ? 8 : 0;

    const hipX = 0;
    const hipY = -28;
    const shX = dir * (moving ? 6 : 2);
    const shY = -54;
    const headX = shX + dir * 2;
    const headY = -66;

    let fHandX = shX + dir * 16;
    let fHandY = shY + 10;
    let bHandX = shX - dir * 12;
    let bHandY = shY + 12;
    let fFootX = dir * (12 + legSwing);
    let fFootY = p.grounded ? 0 : -6;
    let bFootX = -dir * (12 + legSwing);
    let bFootY = p.grounded ? 0 : -10;

    if (p.attackTimer > 0) {
      if (p.attackKind === "a_side") {
        fHandX = shX + dir * 40;
        fHandY = shY + 2;
        fFootX = dir * 36;
        fFootY = -26;
      } else if (p.attackKind === "a_up") {
        fHandX = shX + dir * 8;
        fHandY = shY - 40;
      } else if (p.attackKind === "a_down") {
        fFootX = dir * 38;
        fFootY = -6;
      }
    }

    const drawSkel = (col: string, lw: number) => {
      ctx.strokeStyle = col;
      ctx.lineWidth = lw;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(hipX, hipY);
      ctx.lineTo(shX, shY);
      ctx.moveTo(hipX, hipY);
      ctx.lineTo(fFootX, fFootY);
      ctx.moveTo(hipX, hipY);
      ctx.lineTo(bFootX, bFootY);
      ctx.moveTo(shX, shY);
      ctx.lineTo(fHandX, fHandY);
      ctx.moveTo(shX, shY);
      ctx.lineTo(bHandX, bHandY);
      ctx.stroke();

      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(headX, headY, lw > 7 ? 12 : 9, 0, Math.PI * 2);
      ctx.fill();
    };

    drawSkel(rimColor, 9.5);
    drawSkel("#0b0b10", 6);

    ctx.strokeStyle = rimColor;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(headX - dir * 6, headY - 2);
    ctx.quadraticCurveTo(
      headX - dir * 20,
      headY - 4 + Math.sin(now * 16) * 5,
      headX - dir * 30,
      headY + 4 + Math.cos(now * 13) * 5
    );
    ctx.stroke();

    if (p.attackTimer > 5) {
      if (p.attackKind === "b_special") {
        ctx.save();
        ctx.translate(0, -36);
        ctx.strokeStyle = rimColor;
        ctx.fillStyle = `${rimColor}33`;
        ctx.lineWidth = 3;
        ctx.beginPath();
        for (let i = 0; i < 6; i++) {
          const a = (Math.PI / 3) * i - Math.PI / 6;
          const r = 44;
          if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
          else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      } else {
        ctx.save();
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 5;
        ctx.globalAlpha = 0.75;
        ctx.beginPath();
        if (p.attackKind === "a_up") {
          ctx.arc(0, -54, 44, Math.PI * 1.15, Math.PI * 1.85);
        } else if (p.attackKind === "a_down") {
          ctx.arc(dir * 18, -12, 32, 0, Math.PI * 0.8);
        } else {
          ctx.arc(dir * 26, -40, 32, -0.9, 0.9);
        }
        ctx.stroke();
        ctx.restore();
      }
    }

    ctx.fillStyle = rimColor;
    ctx.font = "900 11px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(p.roleLabel.split("·")[0].trim(), 0, -82);

    ctx.restore();
  }

  private drawFlyingEnemy(ctx: CanvasRenderingContext2D, en: FlyingEnemy, inBeatWindow: boolean): void {
    const col = en.state === "breached" ? "#ef4444" : inBeatWindow ? "#ffffff" : en.color;

    ctx.save();
    ctx.globalAlpha = en.alpha;
    ctx.translate(en.x, en.y);
    if (en.state === "launched") ctx.rotate(en.rot);

    // Clean glowing circle target with bold letter (K = Kick, S = Snare, H = Hi-Hat, M = Melody)
    ctx.shadowColor = col;
    ctx.shadowBlur = inBeatWindow ? 22 : 12;
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(0, 0, 20, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;

    // Dark inner circle for crisp letter contrast
    ctx.fillStyle = inBeatWindow ? col : "#0b0c14";
    ctx.beginPath();
    ctx.arc(0, 0, 15, 0, Math.PI * 2);
    ctx.fill();

    // Bold target letter
    ctx.fillStyle = inBeatWindow ? "#08090f" : col;
    ctx.font = "900 17px ui-monospace, monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(en.label, 0, 1);

    ctx.restore();
  }

  private drawHud(ctx: CanvasRenderingContext2D, now: number): void {
    const w = this.canvas.width;
    const h = this.canvas.height;

    ctx.save();
    ctx.fillStyle = "rgba(8, 9, 16, 0.88)";
    ctx.fillRect(0, 0, w, 66);

    ctx.textAlign = "left";
    ctx.fillStyle = "#ffffff";
    ctx.font = "900 15px system-ui, sans-serif";
    ctx.fillText(this.songTitle, 18, 24);
    const pct = Math.min(100, Math.max(0, (now / this.songDuration) * 100));
    ctx.fillStyle = "#94a3b8";
    ctx.font = "700 12px ui-monospace, monospace";
    ctx.fillText(`BEAT BARRIER DEFENSE · ${this.twoPlayer ? "2P CO-OP" : "1P SOLO"} · ${pct.toFixed(0)}%`, 18, 45);

    // Center NEXUS HP Bar
    const nW = 260;
    const nX = w / 2 - nW / 2;
    ctx.textAlign = "center";
    ctx.fillStyle = "#00e5ff";
    ctx.font = "900 12px system-ui, sans-serif";
    ctx.fillText(`NEXUS CORE INTEGRITY · ${Math.ceil(this.nexusHp)}%`, w / 2, 20);
    ctx.fillStyle = "#1e293b";
    ctx.fillRect(nX, 27, nW, 14);
    ctx.fillStyle = this.nexusHp > 35 ? "#00e5ff" : "#ef4444";
    ctx.fillRect(nX, 27, (nW * this.nexusHp) / 100, 14);

    if (this.teamCombo >= 2) {
      ctx.fillStyle = "#ffe066";
      ctx.font = "900 14px system-ui, sans-serif";
      ctx.fillText(`${this.teamCombo} TEAM COMBO`, w / 2, 58);
    }

    const totalScore = this.players.reduce((s, p) => s + p.score, 0);
    ctx.textAlign = "right";
    ctx.fillStyle = "#00e5ff";
    ctx.font = "900 24px ui-monospace, monospace";
    ctx.fillText(totalScore.toString().padStart(7, "0"), w - 18, 32);

    // Bottom GameCube-on-QWERTY control bar
    ctx.fillStyle = "rgba(8, 9, 16, 0.85)";
    ctx.fillRect(0, h - 42, w, 42);
    ctx.textAlign = "center";
    ctx.fillStyle = "#cbd5e1";
    ctx.font = "700 12px ui-monospace, monospace";
    const controlsText = !this.twoPlayer
      ? "GAMECUBE MAP  ·  STICK: WASD  ·  [A] ATTACK: J  ·  [B] SPECIAL: K  ·  [X/Y] JUMP: I / SPACE  ·  [L] DASH: L"
      : "P1 LEFT (DRUMS): WASD + SPACE(Jump) + F[A] + G[B] + H[L]    |    P2 RIGHT (MELODY): ARROWS + I(Jump) + J[A] + K[B] + L[L]";
    ctx.fillText(controlsText, w / 2, h - 17);

    ctx.restore();
  }
}
