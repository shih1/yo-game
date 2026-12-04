export interface MidiNote {
  midi: number; // 0-127
  time: number; // seconds
  duration: number; // seconds
  velocity: number; // 0-1
  channel: number;
  track: number;
}

export interface ParsedMidi {
  format: number;
  ticksPerQuarter: number;
  bpm: number;
  duration: number;
  notes: MidiNote[];
}

interface TempoChange {
  tick: number;
  usPerQuarter: number;
}

class BinaryReader {
  private view: DataView;
  public pos = 0;

  constructor(buffer: ArrayBuffer) {
    this.view = new DataView(buffer);
  }

  public get length(): number {
    return this.view.byteLength;
  }

  public readUint8(): number {
    return this.view.getUint8(this.pos++);
  }

  public readUint16(): number {
    const v = this.view.getUint16(this.pos, false);
    this.pos += 2;
    return v;
  }

  public readUint32(): number {
    const v = this.view.getUint32(this.pos, false);
    this.pos += 4;
    return v;
  }

  public readString(len: number): string {
    let s = "";
    for (let i = 0; i < len; i++) {
      s += String.fromCharCode(this.readUint8());
    }
    return s;
  }

  public readVLQ(): number {
    let value = 0;
    for (let i = 0; i < 4; i++) {
      const b = this.readUint8();
      value = (value << 7) | (b & 0x7f);
      if ((b & 0x80) === 0) break;
    }
    return value;
  }

  public skip(n: number): void {
    this.pos += n;
  }
}

export function parseMidiBuffer(buffer: ArrayBuffer): ParsedMidi {
  const reader = new BinaryReader(buffer);
  const headerId = reader.readString(4);
  if (headerId !== "MThd") {
    throw new Error("Invalid MIDI file: missing MThd header");
  }
  const headerLen = reader.readUint32();
  const format = reader.readUint16();
  const numTracks = reader.readUint16();
  const division = reader.readUint16();
  if (headerLen > 6) reader.skip(headerLen - 6);

  const ticksPerQuarter = division & 0x8000 ? 480 : division;

  const tempoMap: TempoChange[] = [{ tick: 0, usPerQuarter: 500000 }]; // 120 BPM default
  const rawNotes: Array<{
    midi: number;
    startTick: number;
    endTick: number;
    velocity: number;
    channel: number;
    track: number;
  }> = [];

  for (let t = 0; t < numTracks; t++) {
    if (reader.pos + 8 > reader.length) break;
    const chunkId = reader.readString(4);
    const chunkLen = reader.readUint32();
    const chunkEnd = Math.min(reader.length, reader.pos + chunkLen);

    if (chunkId !== "MTrk") {
      reader.pos = chunkEnd;
      continue;
    }

    let tick = 0;
    let runningStatus = 0;
    const active = new Map<string, { startTick: number; velocity: number }>();

    while (reader.pos < chunkEnd) {
      const delta = reader.readVLQ();
      tick += delta;
      if (reader.pos >= chunkEnd) break;

      let status = reader.readUint8();
      if (status < 0x80) {
        // Running status: rewind 1 byte
        reader.pos--;
        status = runningStatus;
      } else if (status < 0xf0) {
        runningStatus = status;
      }

      if (status === 0xff) {
        // Meta event
        const metaType = reader.readUint8();
        const len = reader.readVLQ();
        if (metaType === 0x51 && len === 3) {
          const us =
            (reader.readUint8() << 16) |
            (reader.readUint8() << 8) |
            reader.readUint8();
          tempoMap.push({ tick, usPerQuarter: us });
        } else {
          reader.skip(len);
        }
      } else if (status === 0xf0 || status === 0xf7) {
        // SysEx
        const len = reader.readVLQ();
        reader.skip(len);
      } else {
        const type = status & 0xf0;
        const channel = status & 0x0f;

        if (type === 0x90) {
          const note = reader.readUint8();
          const vel = reader.readUint8();
          const key = `${channel}:${note}`;
          if (vel > 0) {
            // Close existing note if re-triggered
            const existing = active.get(key);
            if (existing) {
              rawNotes.push({
                midi: note,
                startTick: existing.startTick,
                endTick: Math.max(existing.startTick + 1, tick),
                velocity: existing.velocity / 127,
                channel,
                track: t,
              });
            }
            active.set(key, { startTick: tick, velocity: vel });
          } else {
            const existing = active.get(key);
            if (existing) {
              rawNotes.push({
                midi: note,
                startTick: existing.startTick,
                endTick: Math.max(existing.startTick + 1, tick),
                velocity: existing.velocity / 127,
                channel,
                track: t,
              });
              active.delete(key);
            }
          }
        } else if (type === 0x80) {
          const note = reader.readUint8();
          reader.readUint8(); // release velocity
          const key = `${channel}:${note}`;
          const existing = active.get(key);
          if (existing) {
            rawNotes.push({
              midi: note,
              startTick: existing.startTick,
              endTick: Math.max(existing.startTick + 1, tick),
              velocity: existing.velocity / 127,
              channel,
              track: t,
            });
            active.delete(key);
          }
        } else if (type === 0xc0 || type === 0xd0) {
          reader.readUint8();
        } else {
          reader.readUint8();
          reader.readUint8();
        }
      }
    }

    // Flush any hanging notes
    for (const [key, val] of active.entries()) {
      const [chStr, noteStr] = key.split(":");
      rawNotes.push({
        midi: Number(noteStr),
        startTick: val.startTick,
        endTick: Math.max(val.startTick + ticksPerQuarter / 2, tick),
        velocity: val.velocity / 127,
        channel: Number(chStr),
        track: t,
      });
    }

    reader.pos = chunkEnd;
  }

  // Sort tempo map and build tick -> seconds converter
  tempoMap.sort((a, b) => a.tick - b.tick);
  const tempoSegments: Array<{ tick: number; sec: number; usPerQuarter: number }> = [];
  let accumSec = 0;
  let lastTick = 0;
  let lastUs = 500000;

  for (const tc of tempoMap) {
    accumSec += ((tc.tick - lastTick) / ticksPerQuarter) * (lastUs / 1_000_000);
    tempoSegments.push({ tick: tc.tick, sec: accumSec, usPerQuarter: tc.usPerQuarter });
    lastTick = tc.tick;
    lastUs = tc.usPerQuarter;
  }

  const tickToSec = (tk: number): number => {
    let seg = tempoSegments[0];
    for (let i = 1; i < tempoSegments.length; i++) {
      if (tempoSegments[i].tick <= tk) seg = tempoSegments[i];
      else break;
    }
    return seg.sec + ((tk - seg.tick) / ticksPerQuarter) * (seg.usPerQuarter / 1_000_000);
  };

  const notes: MidiNote[] = rawNotes
    .map((n) => {
      const start = tickToSec(n.startTick);
      const end = tickToSec(n.endTick);
      return {
        midi: n.midi,
        time: start,
        duration: Math.max(0.05, end - start),
        velocity: n.velocity,
        channel: n.channel,
        track: n.track,
      };
    })
    .sort((a, b) => a.time - b.time || a.midi - b.midi);

  // Shift song so first note begins cleanly around 0s
  const offset = notes.length > 0 ? notes[0].time : 0;
  let maxEnd = 0;
  for (const n of notes) {
    n.time -= offset;
    if (n.time + n.duration > maxEnd) maxEnd = n.time + n.duration;
  }

  const primaryTempo = tempoSegments.length > 1 ? tempoSegments[1].usPerQuarter : tempoSegments[0].usPerQuarter;
  const bpm = Math.round(60_000_000 / primaryTempo);

  return {
    format,
    ticksPerQuarter,
    bpm,
    duration: maxEnd,
    notes,
  };
}
