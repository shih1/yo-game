import { MidiNote, ParsedMidi } from "./midiParser";

export type Difficulty = "easy" | "normal" | "insane";

export interface ChartNote {
  id: number;
  lane: 0 | 1 | 2 | 3; // 0=Left(D), 1=Down(F), 2=Up(J), 3=Right(K)
  time: number; // seconds from song start (after lead-in)
  holdDuration: number; // >0 for hold/sustain notes
  hit: boolean;
  missed: boolean;
  holding: boolean;
}

export interface DdrSongMeta {
  id: string;
  title: string;
  composer: string;
  url: string;
  vibe: string;
  accent: string;
  license: string;
}

export const DDR_SONGS: DdrSongMeta[] = [
  {
    id: "happy-birthday",
    title: "HAPPY BIRTHDAY TO YOU",
    composer: "TRADITIONAL · PUBLIC DOMAIN",
    url: "/midi/happy-birthday.mid",
    vibe: "MELODY + CHANNEL-9 DRUMS CO-OP",
    accent: "#22c55e",
    license: "Public Domain",
  },
  {
    id: "bach-bwv847",
    title: "PRELUDE IN C MINOR (BWV 847)",
    composer: "J.S. BACH · 1722",
    url: "/midi/bach-bwv847.mid",
    vibe: "BAROQUE 16TH-NOTE STREAMS",
    accent: "#00e5ff",
    license: "Public Domain (Mutopia / Tone.js)",
  },
  {
    id: "the-entertainer",
    title: "THE ENTERTAINER",
    composer: "SCOTT JOPLIN · 1902",
    url: "/midi/the-entertainer.mid",
    vibe: "SYNCOPATED RAGTIME BOUNCE",
    accent: "#ffaa00",
    license: "Public Domain",
  },
  {
    id: "beethoven-sym7",
    title: "SYMPHONY NO. 7 (ALLEGRETTO)",
    composer: "L. VAN BEETHOVEN · 1812",
    url: "/midi/beethoven-sym7.mid",
    vibe: "DRAMATIC ORCHESTRAL PULSE",
    accent: "#ff2a4b",
    license: "Public Domain",
  },
  {
    id: "speedstream-230",
    title: "HYPERSTREAM 230 BPM",
    composer: "PUBLIC DOMAIN MIDI TEST",
    url: "/midi/speedstream-230.mid",
    vibe: "BOSS-TIER OSU!MANIA SPEED",
    accent: "#d946ef",
    license: "Public Domain / MIT",
  },
];

export const SONG_LEAD_IN_SEC = 2.0;

/**
 * Converts a parsed public-domain MIDI into a musical, fun 4-lane DDR/osu!mania chart.
 */
export function generateChartFromMidi(
  midi: ParsedMidi,
  difficulty: Difficulty,
  maxSongSec = 95
): ChartNote[] {
  // Filter notes within playable window and exclude percussion channel 9 for melody mapping
  const melodic = midi.notes.filter((n) => n.channel !== 9 && n.time <= maxSongSec);
  const source = melodic.length > 20 ? melodic : midi.notes.filter((n) => n.time <= maxSongSec);
  if (source.length === 0) return [];

  // Difficulty spacing & chord density
  const minGapSec = difficulty === "easy" ? 0.34 : difficulty === "normal" ? 0.19 : 0.1;
  const allowJumps = difficulty !== "easy";
  const maxNotesPerTimestamp = difficulty === "insane" ? 2 : difficulty === "normal" ? 2 : 1;

  // Group simultaneous notes (within 25ms)
  const clusters: Array<{ time: number; notes: MidiNote[] }> = [];
  for (const n of source) {
    const last = clusters[clusters.length - 1];
    if (last && Math.abs(n.time - last.time) <= 0.025) {
      last.notes.push(n);
    } else {
      clusters.push({ time: n.time, notes: [n] });
    }
  }

  // Compute pitch range for musical left-to-right mapping
  let minPitch = 127;
  let maxPitch = 0;
  for (const n of source) {
    if (n.midi < minPitch) minPitch = n.midi;
    if (n.midi > maxPitch) maxPitch = n.midi;
  }
  const pitchSpan = Math.max(12, maxPitch - minPitch);

  const chart: ChartNote[] = [];
  let nextId = 1;
  let lastPlacedTime = -10;
  let lastLane = -1;
  let lastPitch = 60;

  for (const cluster of clusters) {
    if (cluster.time - lastPlacedTime < minGapSec) continue;

    // Sort cluster by highest pitch first (melody voice on top!)
    cluster.notes.sort((a, b) => b.midi - a.midi);
    const lead = cluster.notes[0];

    // Map pitch contour smoothly to 0..3
    const norm = (lead.midi - minPitch) / pitchSpan;
    let lane = Math.min(3, Math.max(0, Math.floor(norm * 4))) as 0 | 1 | 2 | 3;

    // Avoid boring jack-hammers on the same lane if pitch moved!
    if (lane === lastLane && lead.midi !== lastPitch) {
      const dir = lead.midi > lastPitch ? 1 : -1;
      lane = ((lane + dir + 4) % 4) as 0 | 1 | 2 | 3;
    }

    const holdDur =
      lead.duration >= 0.45 && difficulty !== "insane"
        ? Math.min(1.1, lead.duration * 0.75)
        : 0;

    chart.push({
      id: nextId++,
      lane,
      time: cluster.time + SONG_LEAD_IN_SEC,
      holdDuration: holdDur,
      hit: false,
      missed: false,
      holding: false,
    });

    // Optional 2-note jump (chord) on big chords in Normal/Insane
    if (
      allowJumps &&
      maxNotesPerTimestamp >= 2 &&
      cluster.notes.length >= 3 &&
      cluster.time - lastPlacedTime >= minGapSec * 1.45
    ) {
      const secondLane = ((lane + 2) % 4) as 0 | 1 | 2 | 3;
      chart.push({
        id: nextId++,
        lane: secondLane,
        time: cluster.time + SONG_LEAD_IN_SEC,
        holdDuration: 0,
        hit: false,
        missed: false,
        holding: false,
      });
    }

    lastPlacedTime = cluster.time;
    lastLane = lane;
    lastPitch = lead.midi;
  }

  return chart;
}
