import { ChartNote, Difficulty, generateChartFromMidi, SONG_LEAD_IN_SEC } from "./chartGenerator";
import { ParsedMidi } from "./midiParser";
import { MidiSynthPlayer } from "./midiSynth";

export type Judgment = "MARVELOUS" | "PERFECT" | "GREAT" | "GOOD" | "MISS";

export interface DdrStats {
  score: number;
  combo: number;
  maxCombo: number;
  health: number; // 0..100
  counts: Record<Judgment, number>;
  finished: boolean;
  failed: boolean;
}

interface HitBurst {
  lane: number;
  life: number;
  maxLife: number;
  color: string;
}

const LANE_COLORS = ["#ff2a4b", "#00e5ff", "#22c55e", "#ffaa00"];
const LANE_KEYS = ["D / ←", "F / ↓", "J / ↑", "K / →"];
const LANE_ARROWS = ["←", "↓", "↑", "→"];

const WINDOWS = {
  MARVELOUS: 0.032,
  PERFECT: 0.062,
  GREAT: 0.1,
  GOOD: 0.14,
};

export class DdrGameEngine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private synth = new MidiSynthPlayer();
  private chart: ChartNote[] = [];
  private songTitle = "";
  private songDuration = 60;
  private scrollSpeed = 640; // px per second
  private lanePressed = [false, false, false, false];
  private bursts: HitBurst[] = [];
  private lastJudgment: { text: Judgment; color: string; timer: number } | null = null;
  private rafId: number | null = null;
  private running = false;

  public stats: DdrStats = this.freshStats();
  public onFinish?: (stats: DdrStats) => void;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Could not initialize 2D context");
    this.ctx = ctx;
  }

  private freshStats(): DdrStats {
    return {
      score: 0,
      combo: 0,
      maxCombo: 0,
      health: 65,
      counts: { MARVELOUS: 0, PERFECT: 0, GREAT: 0, GOOD: 0, MISS: 0 },
      finished: false,
      failed: false,
    };
  }

  public start(midi: ParsedMidi, title: string, difficulty: Difficulty): void {
    this.stop();
    this.songTitle = title;
    this.chart = generateChartFromMidi(midi, difficulty, 95);
    this.songDuration = Math.min(95, midi.duration) + SONG_LEAD_IN_SEC + 1.5;
    this.scrollSpeed = difficulty === "easy" ? 500 : difficulty === "normal" ? 660 : 820;
    this.stats = this.freshStats();
    this.bursts = [];
    this.lastJudgment = null;
    this.lanePressed = [false, false, false, false];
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
  }

  private mapKeyToLane(code: string): number {
    switch (code) {
      case "KeyD":
      case "ArrowLeft":
        return 0;
      case "KeyF":
      case "ArrowDown":
        return 1;
      case "KeyJ":
      case "ArrowUp":
        return 2;
      case "KeyK":
      case "ArrowRight":
        return 3;
      default:
        return -1;
    }
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (e.repeat) return;
    const lane = this.mapKeyToLane(e.code);
    if (lane === -1) return;
    e.preventDefault();
    this.lanePressed[lane] = true;
    this.handleLanePress(lane);
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    const lane = this.mapKeyToLane(e.code);
    if (lane === -1) return;
    this.lanePressed[lane] = false;
  };

  private handleLanePress(lane: number): void {
    if (this.stats.finished || this.stats.failed) return;
    const now = this.synth.getSongTime();

    // Find closest unhit note in this lane within GOOD window
    let best: ChartNote | null = null;
    let bestDiff = Infinity;
    for (const n of this.chart) {
      if (n.lane !== lane || n.hit || n.missed) continue;
      const diff = Math.abs(n.time - now);
      if (diff <= WINDOWS.GOOD && diff < bestDiff) {
        best = n;
        bestDiff = diff;
      }
    }

    if (!best) return;

    best.hit = true;
    let j: Judgment;
    let pts: number;
    let color: string;
    if (bestDiff <= WINDOWS.MARVELOUS) {
      j = "MARVELOUS";
      pts = 300;
      color = "#00e5ff";
      this.synth.playHitTick("marvelous");
    } else if (bestDiff <= WINDOWS.PERFECT) {
      j = "PERFECT";
      pts = 200;
      color = "#ffe066";
      this.synth.playHitTick("perfect");
    } else if (bestDiff <= WINDOWS.GREAT) {
      j = "GREAT";
      pts = 100;
      color = "#22c55e";
      this.synth.playHitTick("great");
    } else {
      j = "GOOD";
      pts = 50;
      color = "#a855f7";
      this.synth.playHitTick("good");
    }

    this.stats.counts[j]++;
    this.stats.combo++;
    if (this.stats.combo > this.stats.maxCombo) this.stats.maxCombo = this.stats.combo;
    this.stats.score += pts + Math.min(150, this.stats.combo * 5);
    this.stats.health = Math.min(100, this.stats.health + (j === "MARVELOUS" ? 3 : 2));
    this.lastJudgment = { text: j, color, timer: 26 };
    this.bursts.push({ lane, life: 16, maxLife: 16, color: LANE_COLORS[lane] });
  }

  private loop = (): void => {
    if (!this.running) return;
    this.update();
    this.render();
    this.rafId = requestAnimationFrame(this.loop);
  };

  private update(): void {
    if (this.stats.finished || this.stats.failed) return;
    const now = this.synth.getSongTime();

    // Check missed notes
    for (const n of this.chart) {
      if (!n.hit && !n.missed && now - n.time > WINDOWS.GOOD) {
        n.missed = true;
        this.stats.counts.MISS++;
        this.stats.combo = 0;
        this.stats.health = Math.max(0, this.stats.health - 7);
        this.lastJudgment = { text: "MISS", color: "#ef4444", timer: 24 };
        this.synth.playHitTick("miss");
      }
    }

    if (this.stats.health <= 0) {
      this.stats.failed = true;
      this.synth.stop();
      this.onFinish?.(this.stats);
      return;
    }

    if (now >= this.songDuration) {
      this.stats.finished = true;
      this.synth.stop();
      this.onFinish?.(this.stats);
    }

    if (this.lastJudgment && this.lastJudgment.timer > 0) {
      this.lastJudgment.timer--;
    }

    for (let i = this.bursts.length - 1; i >= 0; i--) {
      this.bursts[i].life--;
      if (this.bursts[i].life <= 0) this.bursts.splice(i, 1);
    }
  }

  public getAccuracy(): number {
    const c = this.stats.counts;
    const total = c.MARVELOUS + c.PERFECT + c.GREAT + c.GOOD + c.MISS;
    if (total === 0) return 100;
    const weighted = c.MARVELOUS * 1 + c.PERFECT * 0.9 + c.GREAT * 0.65 + c.GOOD * 0.35;
    return (weighted / total) * 100;
  }

  public getGrade(): string {
    if (this.stats.failed) return "F";
    const acc = this.getAccuracy();
    if (acc >= 95) return "S";
    if (acc >= 88) return "A";
    if (acc >= 78) return "B";
    if (acc >= 65) return "C";
    return "D";
  }

  private render(): void {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const now = this.synth.getSongTime();

    // Beat Saber / Neon Synthwave backdrop
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, "#05050a");
    grad.addColorStop(0.55, "#110a24");
    grad.addColorStop(1, "#1e0b2e");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Subtle pulsing horizon grid lines
    const pulse = Math.abs(Math.sin(now * 4.5)) * 0.14;
    ctx.strokeStyle = `rgba(217, 70, 239, ${0.12 + pulse})`;
    ctx.lineWidth = 1;
    for (let y = 0; y < h; y += 48) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    // 4-lane highway geometry
    const laneW = Math.min(110, (w * 0.52) / 4);
    const highwayW = laneW * 4;
    const leftX = (w - highwayW) / 2;
    const receptorY = h - 110;

    // Highway dark track
    ctx.fillStyle = "rgba(6, 7, 14, 0.88)";
    ctx.fillRect(leftX - 8, 0, highwayW + 16, h);
    ctx.strokeStyle = "rgba(255,255,255,0.18)";
    ctx.lineWidth = 2;
    ctx.strokeRect(leftX - 8, 0, highwayW + 16, h);

    // Lane dividers & pressed neon beams
    for (let i = 0; i < 4; i++) {
      const lx = leftX + i * laneW;
      if (this.lanePressed[i]) {
        const beamGrad = ctx.createLinearGradient(0, receptorY, 0, 0);
        beamGrad.addColorStop(0, `${LANE_COLORS[i]}66`);
        beamGrad.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = beamGrad;
        ctx.fillRect(lx, 0, laneW, receptorY);
      }
      if (i > 0) {
        ctx.strokeStyle = "rgba(255,255,255,0.08)";
        ctx.beginPath();
        ctx.moveTo(lx, 0);
        ctx.lineTo(lx, h);
        ctx.stroke();
      }
    }

    // Receptor Bar
    ctx.fillStyle = "rgba(255,255,255,0.08)";
    ctx.fillRect(leftX, receptorY - 22, highwayW, 44);
    for (let i = 0; i < 4; i++) {
      const cx = leftX + i * laneW + laneW / 2;
      const pressed = this.lanePressed[i];
      ctx.save();
      ctx.strokeStyle = pressed ? "#ffffff" : LANE_COLORS[i];
      ctx.fillStyle = pressed ? `${LANE_COLORS[i]}aa` : "rgba(15,17,28,0.85)";
      ctx.lineWidth = pressed ? 4 : 2.5;
      ctx.beginPath();
      ctx.roundRect(cx - laneW * 0.38, receptorY - 22, laneW * 0.76, 44, 10);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = pressed ? "#ffffff" : LANE_COLORS[i];
      ctx.font = "900 24px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(LANE_ARROWS[i], cx, receptorY);

      ctx.fillStyle = "#94a3b8";
      ctx.font = "700 11px ui-monospace, monospace";
      ctx.fillText(LANE_KEYS[i], cx, receptorY + 42);
      ctx.restore();
    }

    // Draw falling DDR / Beat Saber neon notes
    for (const n of this.chart) {
      if (n.hit) continue;
      const dt = n.time - now;
      const y = receptorY - dt * this.scrollSpeed;
      if (y < -120 || y > h + 80) continue;

      const cx = leftX + n.lane * laneW + laneW / 2;
      const col = LANE_COLORS[n.lane];

      // Hold tail
      if (n.holdDuration > 0) {
        const tailH = n.holdDuration * this.scrollSpeed;
        ctx.fillStyle = `${col}55`;
        ctx.fillRect(cx - laneW * 0.16, y - tailH, laneW * 0.32, tailH);
      }

      // Glowing neon Beat Saber block + arrow
      ctx.save();
      ctx.shadowColor = col;
      ctx.shadowBlur = 16;
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.roundRect(cx - laneW * 0.38, y - 19, laneW * 0.76, 38, 9);
      ctx.fill();
      ctx.shadowBlur = 0;

      ctx.fillStyle = "#08090f";
      ctx.font = "900 22px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(LANE_ARROWS[n.lane], cx, y);
      ctx.restore();
    }

    // Hit bursts
    for (const b of this.bursts) {
      const alpha = b.life / b.maxLife;
      const cx = leftX + b.lane * laneW + laneW / 2;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = b.color;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(cx, receptorY, 24 + (1 - alpha) * 44, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Judgment & Combo pop-up
    if (this.lastJudgment && this.lastJudgment.timer > 0) {
      ctx.save();
      ctx.textAlign = "center";
      ctx.font = "900 34px system-ui, sans-serif";
      ctx.fillStyle = this.lastJudgment.color;
      ctx.shadowColor = this.lastJudgment.color;
      ctx.shadowBlur = 14;
      ctx.fillText(this.lastJudgment.text, w / 2, h * 0.44);
      ctx.restore();
    }
    if (this.stats.combo >= 2) {
      ctx.save();
      ctx.textAlign = "center";
      ctx.font = "900 54px system-ui, sans-serif";
      ctx.fillStyle = "#ffffff";
      ctx.fillText(`${this.stats.combo}`, w / 2, h * 0.35);
      ctx.font = "800 13px system-ui, sans-serif";
      ctx.fillStyle = "#94a3b8";
      ctx.fillText("COMBO", w / 2, h * 0.35 + 22);
      ctx.restore();
    }

    // Top HUD (Score, Accuracy, Health Bar, Song Progress)
    ctx.save();
    ctx.fillStyle = "rgba(8, 9, 16, 0.85)";
    ctx.fillRect(0, 0, w, 58);

    ctx.fillStyle = "#ffffff";
    ctx.font = "900 16px system-ui, sans-serif";
    ctx.textAlign = "left";
    ctx.fillText(this.songTitle, 20, 26);

    ctx.fillStyle = "#94a3b8";
    ctx.font = "700 12px ui-monospace, monospace";
    const pct = Math.min(100, Math.max(0, (now / this.songDuration) * 100));
    ctx.fillText(`PROGRESS ${pct.toFixed(0)}%`, 20, 44);

    // Health bar center
    const hbW = 220;
    const hbX = w / 2 - hbW / 2;
    ctx.fillStyle = "#1e293b";
    ctx.fillRect(hbX, 20, hbW, 16);
    ctx.fillStyle = this.stats.health > 30 ? "#22c55e" : "#ef4444";
    ctx.fillRect(hbX, 20, (hbW * this.stats.health) / 100, 16);

    // Score & Accuracy right
    ctx.textAlign = "right";
    ctx.fillStyle = "#00e5ff";
    ctx.font = "900 24px ui-monospace, monospace";
    ctx.fillText(this.stats.score.toString().padStart(7, "0"), w - 20, 28);
    ctx.fillStyle = "#ffe066";
    ctx.font = "700 13px ui-monospace, monospace";
    ctx.fillText(`${this.getAccuracy().toFixed(1)}% · ${this.getGrade()}`, w - 20, 46);
    ctx.restore();
  }
}
