import { GameEvent } from "../engine/types";

class ArcadeSfx {
  private ctx: AudioContext | null = null;
  public muted = false;

  private ensureCtx(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
    }
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  public unlock(): void {
    this.ensureCtx();
  }

  public playEvents(events: GameEvent[]): void {
    for (const ev of events) {
      switch (ev.type) {
        case "hit":
          this.playHit(false, ev.magnitude ?? 6);
          break;
        case "sweetspot":
          this.playHit(true, ev.magnitude ?? 12);
          break;
        case "shield_hit":
          this.playTone(320, 140, 0.08, "triangle", 0.18);
          break;
        case "shield_break":
          this.playNoise(0.32, 900, 0.3);
          this.playTone(540, 90, 0.35, "sawtooth", 0.2);
          break;
        case "ko":
          this.playNoise(0.45, 500, 0.35);
          this.playTone(180, 40, 0.45, "sawtooth", 0.25);
          break;
        case "shine":
          // Iconic Melee Fox Shine blip!
          this.playTone(1480, 2240, 0.055, "square", 0.14);
          break;
        case "lcancel":
          this.playTone(980, 1560, 0.06, "sine", 0.09);
          break;
        case "wavedash":
          this.playNoise(0.07, 1600, 0.11);
          break;
        case "tech":
          this.playTone(620, 1180, 0.08, "triangle", 0.14);
          break;
        case "jump":
          this.playTone(210, 420, 0.06, "sine", 0.08);
          break;
        case "dash":
          this.playNoise(0.05, 1100, 0.08);
          break;
        case "grab":
          this.playTone(260, 380, 0.06, "square", 0.1);
          break;
        case "swing":
          this.playNoise(0.055, 2200, 0.07);
          break;
      }
    }
  }

  public playHit(sweetspot: boolean, mag: number): void {
    const intensity = Math.min(1, mag / 14);
    this.playNoise(sweetspot ? 0.14 : 0.08, sweetspot ? 2400 : 1200, 0.16 + intensity * 0.14);
    this.playTone(
      sweetspot ? 460 : 190,
      sweetspot ? 110 : 65,
      sweetspot ? 0.16 : 0.09,
      sweetspot ? "sawtooth" : "triangle",
      0.16 + intensity * 0.12
    );
    if (sweetspot) {
      // Electric crackle ping
      this.playTone(1240, 620, 0.12, "square", 0.11);
    }
  }

  public playTone(
    freqStart: number,
    freqEnd: number,
    duration: number,
    type: OscillatorType,
    volume: number
  ): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + duration);
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration);
  }

  public playNoise(duration: number, filterFreq: number, volume: number): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * duration));
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(filterFreq, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
    src.stop(now + duration);
  }
}

export const arcadeSfx = new ArcadeSfx();
