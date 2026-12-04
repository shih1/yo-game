import { Difficulty, SONG_LEAD_IN_SEC } from "../ddr/chartGenerator";
import { MidiNote, ParsedMidi } from "../ddr/midiParser";

export type SpawnSide = -1 | 1; // -1 = Left edge (DRUMS), +1 = Right edge (MELODY)
export type LaneHeight = "floor" | "mid" | "high";
export type StemRole = "drums" | "melody";

export interface FlyingEnemy {
  id: number;
  owner: 0 | 1; // 0 = P1 (LEFT / DRUMS), 1 = P2 (RIGHT / MELODY)
  role: StemRole;
  label: "K" | "S" | "H" | "M"; // K=Kick, S=Snare, H=Hi-Hat, M=Melody
  color: string;
  side: SpawnSide;
  height: LaneHeight;
  hitTime: number; // EXACT seconds when enemy crosses the Beat Barrier!
  pitch: number;
  isHeavy: boolean;
  state: "approaching" | "breached" | "launched" | "hit_nexus";
  // Visual position & launch physics
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vrot: number;
  alpha: number;
}

export interface BrawlWaves {
  p1Drums: FlyingEnemy[];
  p2Melody: FlyingEnemy[];
  // Keep backward-compatible aliases if needed
  p1Melody: FlyingEnemy[];
  p2Rhythm: FlyingEnemy[];
  duration: number;
}

/**
 * Splits a parsed public-domain MIDI into two sides converging on the Beat Barrier around the Nexus:
 * - LEFT SIDE  (P1 · DRUMS):  Channel 9 percussion if present, otherwise lower-register bass pulse
 * - RIGHT SIDE (P2 · MELODY): Upper-register lead melody
 */
export function generateBrawlWaves(
  midi: ParsedMidi,
  difficulty: Difficulty,
  twoPlayer: boolean,
  maxSongSec = 95
): BrawlWaves {
  const windowed = midi.notes.filter((n) => n.time <= maxSongSec);
  if (windowed.length === 0) {
    return { p1Drums: [], p2Melody: [], p1Melody: [], p2Rhythm: [], duration: 10 };
  }

  const percussion = windowed.filter((n) => n.channel === 9);
  const pitched = windowed.filter((n) => n.channel !== 9);

  const sortedPitches = pitched.map((n) => n.midi).sort((a, b) => a - b);
  const splitPitch =
    sortedPitches.length > 0 ? sortedPitches[Math.floor(sortedPitches.length * 0.45)] : 60;

  const melodyNotes = pitched.filter((n) => n.midi >= splitPitch);
  const drumNotes =
    percussion.length >= 25
      ? percussion
      : pitched.filter((n) => n.midi < splitPitch);

  const minGapMelody = difficulty === "easy" ? 0.35 : difficulty === "normal" ? 0.09 : 0.06;
  const minGapDrums = difficulty === "easy" ? 0.45 : difficulty === "normal" ? 0.24 : 0.14;

  let nextId = 1;

  const buildStem = (
    notes: MidiNote[],
    owner: 0 | 1,
    role: StemRole,
    side: SpawnSide
  ): FlyingEnemy[] => {
    const minGap = role === "drums" ? minGapDrums : minGapMelody;
    const src = notes.length >= 12 ? notes : windowed;
    let minP = 127;
    let maxP = 0;
    for (const n of src) {
      if (n.midi < minP) minP = n.midi;
      if (n.midi > maxP) maxP = n.midi;
    }
    const span = Math.max(12, maxP - minP);

    const out: FlyingEnemy[] = [];
    let lastTime = -10;

    for (const n of src) {
      if (n.time - lastTime < minGap) continue;

      const norm = (n.midi - minP) / span;
      let height: LaneHeight;
      let label: "K" | "S" | "H" | "M";
      let color: string;

      if (role === "drums") {
        // Kick = floor ('K'), Snare = mid platform ('S'), Hi-Hat = high platform ('H')
        if (n.channel === 9) {
          if (n.midi <= 36) {
            height = "floor";
            label = "K";
            color = "#ff4d4d";
          } else if (n.midi === 38) {
            height = "mid";
            label = "S";
            color = "#ffaa00";
          } else {
            height = "high";
            label = "H";
            color = "#d946ef";
          }
        } else {
          height = norm > 0.65 ? "mid" : "floor";
          label = height === "mid" ? "S" : "K";
          color = height === "mid" ? "#ffaa00" : "#ff4d4d";
        }
      } else {
        height = norm > 0.72 ? "high" : norm > 0.36 ? "mid" : "floor";
        label = "M";
        color = "#00e5ff";
      }

      out.push({
        id: nextId++,
        owner: twoPlayer ? owner : 0,
        role,
        label,
        color,
        side,
        height,
        hitTime: n.time + SONG_LEAD_IN_SEC,
        pitch: n.midi,
        isHeavy: role === "drums",
        state: "approaching",
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        rot: 0,
        vrot: 0,
        alpha: 1,
      });

      lastTime = n.time;
    }
    return out;
  };

  // LEFT (-1) = DRUMS (P1), RIGHT (+1) = MELODY (P2)
  const leftDrums = buildStem(drumNotes, 0, "drums", -1);
  const rightMelody = buildStem(melodyNotes, 1, "melody", 1);

  return {
    p1Drums: leftDrums,
    p2Melody: rightMelody,
    p1Melody: rightMelody,
    p2Rhythm: leftDrums,
    duration: Math.min(maxSongSec, midi.duration) + SONG_LEAD_IN_SEC + 1.5,
  };
}
