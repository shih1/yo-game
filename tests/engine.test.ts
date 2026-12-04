import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { generateBrawlWaves } from "../src/brawl/midiStemSplitter";
import { generateChartFromMidi } from "../src/ddr/chartGenerator";
import { parseMidiBuffer } from "../src/ddr/midiParser";
import { RollbackSession } from "../src/engine/rollback";
import { createGameState, stepGame } from "../src/engine/simulation";
import {
  INPUT_ATTACK,
  INPUT_DOWN,
  INPUT_JUMP,
  INPUT_RIGHT,
  INPUT_SHIELD,
  INPUT_SPECIAL,
} from "../src/engine/types";

describe("Stickman Melee Deterministic Engine", () => {
  it("runs deterministically for identical input sequences", () => {
    const s1 = createGameState("blitz", "kensei", "obsidian_arena", true);
    const s2 = createGameState("blitz", "kensei", "obsidian_arena", true);

    const sequence: Array<[number, number]> = [
      [INPUT_RIGHT, 0],
      [INPUT_RIGHT, 0],
      [INPUT_JUMP, INPUT_ATTACK],
      [0, 0],
      [0, 0],
      [INPUT_RIGHT | INPUT_SHIELD, 0],
      [INPUT_DOWN | INPUT_SPECIAL, 0],
    ];

    for (let i = 0; i < 40; i++) {
      const inp = sequence[i % sequence.length];
      stepGame(s1, inp);
      stepGame(s2, inp);
    }

    expect(s1.fighters[0]).toEqual(s2.fighters[0]);
    expect(s1.fighters[1]).toEqual(s2.fighters[1]);
  });

  it("executes Blitz 3f jumpsquat + wavedash with 10f waveland lag", () => {
    const s = createGameState("blitz", "titan", "obsidian_arena", true);
    // Frame 1: Press Jump -> enters jumpsquat
    stepGame(s, [INPUT_JUMP, 0]);
    expect(s.fighters[0].state).toBe("jumpsquat");
    // Frame 2 & 3: still in 3f jumpsquat, release jump for short hop
    stepGame(s, [0, 0]);
    stepGame(s, [INPUT_RIGHT | INPUT_SHIELD, 0]);
    // On frame 3 jumpsquat finishes, enters air and immediately triggers airdodge -> lands next frame as waveland!
    for (let i = 0; i < 5; i++) {
      stepGame(s, [0, 0]);
      if (s.fighters[0].state === "waveland") break;
    }
    expect(s.fighters[0].state).toBe("waveland");
    expect(s.fighters[0].stateDuration).toBe(10);
    expect(s.fighters[0].vx).toBeGreaterThan(5);
  });

  it("executes Blitz Frame-1 Shine and Frame-4 Jump-Cancel", () => {
    const s = createGameState("blitz", "kensei", "obsidian_arena", true);
    // Put opponent right next to Blitz
    s.fighters[1].x = s.fighters[0].x + 20;

    stepGame(s, [INPUT_DOWN | INPUT_SPECIAL, 0]);
    expect(s.fighters[0].currentMove).toBe("downB");
    // Frame 1 Shine hits immediately!
    expect(s.fighters[1].damage).toBeGreaterThan(0);

    // Step past hitlag and jump-cancel on frame 4+
    for (let i = 0; i < 12; i++) {
      stepGame(s, [i === 10 ? INPUT_JUMP : 0, 0]);
    }
    expect(["jumpsquat", "airborne"]).toContain(s.fighters[0].state);
  });

  it("RollbackSession rewinds and converges to authoritative state", () => {
    const auth = createGameState("blitz", "titan", "sky_dojo", false);
    const rb = new RollbackSession("blitz", "titan", "sky_dojo", 0, 0);

    // Advance 20 frames locally while remote inputs are delayed
    for (let f = 0; f < 20; f++) {
      const p0In = f % 4 === 0 ? INPUT_RIGHT : 0;
      const p1In = f === 10 ? INPUT_ATTACK : INPUT_RIGHT;
      stepGame(auth, [p0In, p1In]);

      rb.recordLocalInput(p0In);
      rb.advanceFrame();
      // Deliver remote input 3 frames late to force rollback!
      if (f >= 3) {
        const delayedFrame = f - 3;
        const delayedP1 = delayedFrame === 10 ? INPUT_ATTACK : INPUT_RIGHT;
        rb.receiveRemoteInput(delayedFrame, delayedP1);
      }
    }

    // Deliver remaining 3 delayed frames
    for (let f = 17; f < 20; f++) {
      rb.receiveRemoteInput(f, f === 10 ? INPUT_ATTACK : INPUT_RIGHT);
    }

    expect(rb.stats.rollbackCount).toBeGreaterThan(0);
    expect(rb.state.fighters[0].x).toBeCloseTo(auth.fighters[0].x, 5);
    expect(rb.state.fighters[1].x).toBeCloseTo(auth.fighters[1].x, 5);
  });
});

describe("Neon Step DDR Public Domain MIDI Loader", () => {
  const midiFiles = [
    "happy-birthday.mid",
    "bach-bwv847.mid",
    "the-entertainer.mid",
    "beethoven-sym7.mid",
    "speedstream-230.mid",
  ];

  for (const file of midiFiles) {
    it(`parses ${file} and generates a valid 4-lane DDR chart`, () => {
      const buf = readFileSync(resolve(process.cwd(), "public/midi", file));
      const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      const parsed = parseMidiBuffer(ab);

      expect(parsed.notes.length).toBeGreaterThan(50);
      expect(parsed.duration).toBeGreaterThan(5);

      const chart = generateChartFromMidi(parsed, "normal");
      expect(chart.length).toBeGreaterThan(30);
      for (const note of chart) {
        expect(note.lane).toBeGreaterThanOrEqual(0);
        expect(note.lane).toBeLessThanOrEqual(3);
      }

      const waves2p = generateBrawlWaves(parsed, "normal", true);
      expect(waves2p.p1Melody.length).toBeGreaterThan(20);
      expect(waves2p.p2Rhythm.length).toBeGreaterThan(20);
    });
  }
});
