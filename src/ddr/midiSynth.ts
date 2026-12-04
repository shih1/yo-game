import { SONG_LEAD_IN_SEC } from "./chartGenerator";
import { MidiNote, ParsedMidi } from "./midiParser";

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Polyphonic Web Audio MIDI Synthesizer with Beat Saber / Synthwave arcade timbre.
 * Runs a lookahead scheduler locked to AudioContext.currentTime for rock-solid rhythm sync!
 */
export class MidiSynthPlayer {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private notes: MidiNote[] = [];
  private nextNoteIndex = 0;
  private startAudioTime = 0;
  private schedulerId: number | null = null;
  private playing = false;

  public start(midi: ParsedMidi, maxSongSec = 95): void {
    this.stop();

    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new AC();
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = 0.28;
    this.masterGain.connect(this.ctx.destination);

    this.notes = midi.notes.filter((n) => n.time <= maxSongSec);
    this.nextNoteIndex = 0;
    this.startAudioTime = this.ctx.currentTime + 0.05;
    this.playing = true;

    this.schedulerId = window.setInterval(() => this.scheduleAhead(), 25);
    this.scheduleAhead();
  }

  public getSongTime(): number {
    if (!this.ctx || !this.playing) return 0;
    return this.ctx.currentTime - this.startAudioTime;
  }

  public playHitTick(quality: "marvelous" | "perfect" | "great" | "good" | "miss"): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    if (quality === "miss") {
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(115, now);
      osc.frequency.exponentialRampToValueAtTime(55, now + 0.11);
      gain.gain.setValueAtTime(0.22, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    } else {
      osc.type = "triangle";
      const freq = quality === "marvelous" ? 1320 : quality === "perfect" ? 1040 : 780;
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.5, now + 0.04);
      gain.gain.setValueAtTime(0.18, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
    }
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.12);
  }

  private scheduleAhead(): void {
    if (!this.ctx || !this.masterGain || !this.playing) return;
    const lookahead = 0.18;
    const currentSongSec = this.getSongTime();

    while (this.nextNoteIndex < this.notes.length) {
      const note = this.notes[this.nextNoteIndex];
      const scheduledSongTime = note.time + SONG_LEAD_IN_SEC;
      if (scheduledSongTime > currentSongSec + lookahead) break;

      const audioWhen = this.startAudioTime + scheduledSongTime;
      if (audioWhen >= this.ctx.currentTime - 0.05) {
        this.triggerVoice(note, Math.max(this.ctx.currentTime, audioWhen));
      }
      this.nextNoteIndex++;
    }
  }

  private triggerVoice(note: MidiNote, when: number): void {
    if (!this.ctx || !this.masterGain) return;

    // Channel 9 Percussion (Kick / Snare / Hi-Hat)
    if (note.channel === 9) {
      if (note.midi <= 36) {
        // Punchy Kick drum
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(145, when);
        osc.frequency.exponentialRampToValueAtTime(38, when + 0.11);
        gain.gain.setValueAtTime(0.36, when);
        gain.gain.exponentialRampToValueAtTime(0.001, when + 0.12);
        osc.connect(gain);
        gain.connect(this.masterGain);
        osc.start(when);
        osc.stop(when + 0.13);
      } else {
        // Crisp Snare / Hi-Hat burst
        const dur = note.midi === 38 ? 0.09 : 0.035;
        const len = Math.max(1, Math.floor(this.ctx.sampleRate * dur));
        const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const data = buf.getChannelData(0);
        for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
        const src = this.ctx.createBufferSource();
        src.buffer = buf;
        const flt = this.ctx.createBiquadFilter();
        flt.type = note.midi === 38 ? "bandpass" : "highpass";
        flt.frequency.setValueAtTime(note.midi === 38 ? 1600 : 6500, when);
        const gain = this.ctx.createGain();
        gain.gain.setValueAtTime(note.midi === 38 ? 0.24 : 0.1, when);
        gain.gain.exponentialRampToValueAtTime(0.001, when + dur);
        src.connect(flt);
        flt.connect(gain);
        gain.connect(this.masterGain);
        src.start(when);
        src.stop(when + dur + 0.01);
      }
      return;
    }

    const dur = Math.min(1.6, Math.max(0.07, note.duration));
    const isBass = note.midi < 54;

    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    // Synthwave / Beat Saber arcade voice pairing
    osc.type = isBass ? "sawtooth" : "triangle";
    osc.frequency.setValueAtTime(midiToFreq(note.midi), when);

    filter.type = "lowpass";
    filter.frequency.setValueAtTime(isBass ? 700 : 3200, when);
    filter.frequency.exponentialRampToValueAtTime(isBass ? 220 : 1200, when + dur);

    const peak = Math.min(0.32, (0.12 + note.velocity * 0.22) * (isBass ? 0.9 : 0.75));
    gain.gain.setValueAtTime(0.001, when);
    gain.gain.linearRampToValueAtTime(peak, when + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.001, when + dur + 0.05);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);

    osc.start(when);
    osc.stop(when + dur + 0.06);
  }

  public stop(): void {
    this.playing = false;
    if (this.schedulerId !== null) {
      clearInterval(this.schedulerId);
      this.schedulerId = null;
    }
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.masterGain = null;
  }
}
