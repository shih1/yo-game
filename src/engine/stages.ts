import { StageData, StageId } from "./types";

export const STAGES: Record<StageId, StageData> = {
  obsidian_arena: {
    id: "obsidian_arena",
    name: "OBSIDIAN ARENA",
    subtitle: "FINAL DESTINATION · FLAT TOURNAMENT STAGE",
    mainFloor: { x: -340, y: 120, width: 680, passThrough: false },
    platforms: [],
    ledges: {
      left: { x: -340, y: 120 },
      right: { x: 340, y: 120 },
    },
    blastzones: {
      left: -680,
      right: 680,
      top: -460,
      bottom: 420,
    },
    spawns: [
      { x: -160, y: 120, facing: 1 },
      { x: 160, y: 120, facing: -1 },
    ],
    theme: {
      skyTop: "#09090e",
      skyBottom: "#2a0c14",
      accent: "#ff2a4b",
      floorFill: "#111218",
      floorEdge: "#ff2a4b",
      platformFill: "#252734",
      silhouette: "#14080d",
    },
  },
  sky_dojo: {
    id: "sky_dojo",
    name: "SKY DOJO",
    subtitle: "BATTLEFIELD · TRI-PLATFORM ARENA",
    mainFloor: { x: -310, y: 135, width: 620, passThrough: false },
    platforms: [
      { x: -245, y: 20, width: 145, passThrough: true },
      { x: 100, y: 20, width: 145, passThrough: true },
      { x: -75, y: -95, width: 150, passThrough: true },
    ],
    ledges: {
      left: { x: -310, y: 135 },
      right: { x: 310, y: 135 },
    },
    blastzones: {
      left: -660,
      right: 660,
      top: -470,
      bottom: 430,
    },
    spawns: [
      { x: -165, y: 135, facing: 1 },
      { x: 165, y: 135, facing: -1 },
    ],
    theme: {
      skyTop: "#0a101d",
      skyBottom: "#2a1b12",
      accent: "#f59e0b",
      floorFill: "#12151f",
      floorEdge: "#f59e0b",
      platformFill: "#202536",
      silhouette: "#0e121c",
    },
  },
};

export const STAGE_LIST: StageId[] = ["obsidian_arena", "sky_dojo"];
