import "./style.css";
import { arcadeSfx } from "./audio/sfx";
import { BrawlResult, RhythmBrawlEngine } from "./brawl/rhythmBrawl";
import { DDR_SONGS, Difficulty } from "./ddr/chartGenerator";
import { DdrGameEngine, DdrStats } from "./ddr/ddrGame";
import { parseMidiBuffer, ParsedMidi } from "./ddr/midiParser";
import { computeDummyInput, DummyMode } from "./engine/ai";
import { FIXED_DT } from "./engine/constants";
import { FIGHTER_LIST, FIGHTERS } from "./engine/fighters";
import { RollbackSession } from "./engine/rollback";
import { createGameState, stepGame } from "./engine/simulation";
import { STAGE_LIST, STAGES } from "./engine/stages";
import { FighterId, GameState, StageId } from "./engine/types";
import { KeyboardPoller } from "./input/keyboard";
import { createRandomRoomCode, joinQuickMatch, MatchRoomClient, RoomPlayerInfo } from "./net/client";
import { MeleeRenderer } from "./render/meleeRenderer";

type AppView =
  | "hub"
  | "brawl_menu"
  | "brawl_game"
  | "melee_menu"
  | "melee_lobby"
  | "melee_game"
  | "ddr_menu"
  | "ddr_game";

type MeleeMode = "training" | "local2p" | "online";

const root = document.getElementById("app")!;
const keyboard = new KeyboardPoller();
const meleeRenderer = new MeleeRenderer();

// Global app state
let view: AppView = "hub";
let meleeMode: MeleeMode = "training";
let p1Fighter: FighterId = "blitz";
let p2Fighter: FighterId = "kensei";
let selectedStage: StageId = "obsidian_arena";

// Training options
let showHitboxes = true;
let showFrameData = true;
let dummyMode: DummyMode = "recover";

// Online state
let roomCode = "";
let roomClient: MatchRoomClient | null = null;
let cancelQuickMatch: (() => void) | null = null;
let localSlot: 0 | 1 = 0;
let roomPlayers: RoomPlayerInfo[] = [];
let onlineReady = false;
let onlineStatus = "";
let pingMs = 0;

// Active Melee loop
let meleeState: GameState | null = null;
let rollbackSession: RollbackSession | null = null;
let meleeRaf: number | null = null;

// Active DDR & Rhythm Brawl state
let selectedSongIdx = 0;
let ddrDifficulty: Difficulty = "normal";
let customMidi: { title: string; parsed: ParsedMidi } | null = null;
let ddrEngine: DdrGameEngine | null = null;
let brawlEngine: RhythmBrawlEngine | null = null;
let brawlTwoPlayer = true;
let ddrLoading = false;
let ddrError = "";

function stopAllGames(): void {
  if (meleeRaf !== null) {
    cancelAnimationFrame(meleeRaf);
    meleeRaf = null;
  }
  keyboard.detach();
  if (ddrEngine) {
    ddrEngine.stop();
    ddrEngine = null;
  }
  if (brawlEngine) {
    brawlEngine.stop();
    brawlEngine = null;
  }
  if (cancelQuickMatch) {
    cancelQuickMatch();
    cancelQuickMatch = null;
  }
}

function leaveOnlineRoom(): void {
  if (roomClient) {
    roomClient.close();
    roomClient = null;
  }
  onlineReady = false;
  roomPlayers = [];
  onlineStatus = "";
}

function render(): void {
  if (view === "hub") renderHub();
  else if (view === "brawl_menu") renderBrawlMenu();
  else if (view === "melee_menu") renderMeleeMenu();
  else if (view === "melee_lobby") renderMeleeLobby();
  else if (view === "melee_game") renderMeleeGame();
  else if (view === "ddr_menu") renderDdrMenu();
}

// ============================================================================
// 1. DUAL-GAME + HYBRID ARCADE HUB
// ============================================================================
function renderHub(): void {
  stopAllGames();
  leaveOnlineRoom();
  root.innerHTML = `
    <div class="screen">
      <div class="brand-title">YO-GAME ARCADE</div>
      <div class="brand-sub">FAST KEYBOARD INPUT · STRICT FRAME DATA · FIGHT THE MUSIC</div>
      <div class="hub-grid">
        <div class="game-card brawl" id="go-brawl">
          <span class="badge gold">★ PROTECT THE NEXUS · 1P / 2P CO-OP</span>
          <h2 style="font-size:1.65rem;font-weight:900;font-style:italic;color:var(--gold);">NEXUS BRAWL</h2>
          <p style="color:var(--muted);font-size:0.9rem;line-height:1.5;">
            Stickman Melee meets Rhythm Defense! Smash enemies on the exact beat as they cross your glowing <b>BEAT BARRIER</b> around the <b>NEXUS CORE</b>.
            <b>Left = DRUMS (P1)</b>, <b>Right = MELODY (P2)</b>!
          </p>
          <div style="margin-top:auto;padding-top:10px;">
            <span class="btn gold" style="display:inline-block;">PROTECT THE NEXUS →</span>
          </div>
        </div>

        <div class="game-card melee" id="go-melee">
          <span class="badge red">PLATFORM FIGHTER · 60FPS ROLLBACK</span>
          <h2 style="font-size:1.65rem;font-weight:900;font-style:italic;">STICKMAN MELEE</h2>
          <p style="color:var(--muted);font-size:0.9rem;line-height:1.5;">
            Super Smash Bros. Melee physics &amp; strict frame data. Wavedashing, dash-dancing,
            Frame-1 Shine, L-canceling, hitboxes &amp; online 1v1 rollback netcode.
          </p>
          <div style="margin-top:auto;padding-top:10px;">
            <span class="btn primary" style="display:inline-block;">ENTER ARENA →</span>
          </div>
        </div>

        <div class="game-card ddr" id="go-ddr">
          <span class="badge purple">4-KEY RHYTHM · PUBLIC DOMAIN MIDI</span>
          <h2 style="font-size:1.65rem;font-weight:900;font-style:italic;">NEON STEP DDR</h2>
          <p style="color:var(--muted);font-size:0.9rem;line-height:1.5;">
            Classic 4-key osu!mania / DDR / Beat Saber highway powered by real public-domain classical MIDI files
            + custom .MID loader &amp; Web Audio neon synth.
          </p>
          <div style="margin-top:auto;padding-top:10px;">
            <span class="btn purple" style="display:inline-block;">DROP THE BEAT →</span>
          </div>
        </div>
      </div>
    </div>
  `;

  document.getElementById("go-brawl")!.onclick = () => {
    arcadeSfx.unlock();
    view = "brawl_menu";
    render();
  };
  document.getElementById("go-melee")!.onclick = () => {
    arcadeSfx.unlock();
    view = "melee_menu";
    render();
  };
  document.getElementById("go-ddr")!.onclick = () => {
    arcadeSfx.unlock();
    view = "ddr_menu";
    render();
  };
}

// ============================================================================
// 1B. RHYTHM BRAWL MENU & GAMEPLAY (STICKMAN FIGHTER x DDR · 1P & 2P CO-OP)
// ============================================================================
function renderBrawlMenu(): void {
  stopAllGames();
  root.innerHTML = `
    <div class="screen">
      <div class="panel">
        <div class="row" style="justify-content:space-between;margin-bottom:12px;">
          <div>
            <span class="badge gold">PROTECT THE NEXUS · GAMECUBE-ON-QWERTY</span>
            <h1 style="font-size:1.85rem;font-weight:900;font-style:italic;margin-top:4px;">DEFEND THE CORE FROM THE MUSIC</h1>
          </div>
          <button class="btn small" id="brawl-back">← ARCADE HUB</button>
        </div>

        <div class="row" style="margin-bottom:12px;">
          <button class="btn ${!brawlTwoPlayer ? "gold" : ""}" id="brawl-1p">👤 1P SOLO (BOTH BARRIERS)</button>
          <button class="btn ${brawlTwoPlayer ? "gold" : ""}" id="brawl-2p">👥 2P CO-OP (LEFT: DRUMS · RIGHT: MELODY)</button>
        </div>

        <div class="row" style="margin-bottom:12px;font-size:0.82rem;">
          <span style="color:var(--gold);font-weight:800;">P1 (${brawlTwoPlayer ? "LEFT · DRUMS" : "SOLO"}):</span>
          ${FIGHTER_LIST.map((id) => `<button class="btn small ${p1Fighter === id ? "cyan" : ""}" data-bp1="${id}">${FIGHTERS[id].name}</button>`).join("")}
          ${
            brawlTwoPlayer
              ? `<span style="color:var(--cyan);font-weight:800;margin-left:12px;">P2 (RIGHT · MELODY):</span>
                 ${FIGHTER_LIST.map((id) => `<button class="btn small ${p2Fighter === id ? "primary" : ""}" data-bp2="${id}">${FIGHTERS[id].name}</button>`).join("")}`
              : ""
          }
        </div>

        <div class="song-list">
          ${DDR_SONGS.map(
            (s, i) => `
            <div class="song-item ${!customMidi && selectedSongIdx === i ? "selected" : ""}" data-bsong="${i}">
              <div>
                <div style="font-weight:900;color:${s.accent};font-size:1.02rem;">${s.title}</div>
                <div style="font-size:0.78rem;color:var(--muted);margin-top:2px;">${s.composer} · ${s.vibe}</div>
              </div>
              <span style="font-size:0.72rem;color:#cbd5e1;font-weight:700;">${s.license}</span>
            </div>
          `
          ).join("")}
        </div>

        <div class="row" style="margin-top:12px;">
          <span style="font-size:0.8rem;font-weight:800;color:var(--muted);">DIFFICULTY:</span>
          ${(["easy", "normal", "insane"] as Difficulty[])
            .map((d) => `<button class="btn small ${ddrDifficulty === d ? "gold" : ""}" data-bdiff="${d}">${d.toUpperCase()}</button>`)
            .join("")}
          <label class="btn small cyan" style="margin-left:auto;cursor:pointer;">
            📂 LOAD ANY .MID FILE
            <input type="file" id="brawl-midi-upload" accept=".mid,.midi" style="display:none;" />
          </label>
        </div>

        ${ddrError ? `<p style="color:var(--red);margin-top:10px;font-weight:700;">${ddrError}</p>` : ""}

        <button class="btn gold" id="brawl-play" style="width:100%;margin-top:14px;font-size:1.05rem;" ${ddrLoading ? "disabled" : ""}>
          ${ddrLoading ? "LOADING MIDI..." : "⚔ START RHYTHM BRAWL"}
        </button>

        <div class="controls-hint">
          <b>1P GameCube-on-QWERTY:</b> Control Stick <b>WASD</b> · <b>[A] Attack: J</b> · <b>[B] Special: K</b> · <b>[X/Y] Jump: I / SPACE</b> · <b>[L] Dash: L</b><br/>
          <b>2P Co-op:</b> <b>P1 LEFT (DRUMS)</b> Move <b>WASD</b> + Jump <b>SPACE</b> + <b>F [A] / G [B] / H [L]</b> · <b>P2 RIGHT (MELODY)</b> Move <b>Arrows</b> + Jump <b>I</b> + <b>J [A] / K [B] / L [L]</b>
        </div>
      </div>
    </div>
  `;

  document.getElementById("brawl-back")!.onclick = () => {
    view = "hub";
    render();
  };
  document.getElementById("brawl-1p")!.onclick = () => {
    brawlTwoPlayer = false;
    render();
  };
  document.getElementById("brawl-2p")!.onclick = () => {
    brawlTwoPlayer = true;
    render();
  };
  root.querySelectorAll<HTMLElement>("[data-bp1]").forEach((el) => {
    el.onclick = () => {
      p1Fighter = el.dataset.bp1 as FighterId;
      render();
    };
  });
  root.querySelectorAll<HTMLElement>("[data-bp2]").forEach((el) => {
    el.onclick = () => {
      p2Fighter = el.dataset.bp2 as FighterId;
      render();
    };
  });
  root.querySelectorAll<HTMLElement>("[data-bsong]").forEach((el) => {
    el.onclick = () => {
      customMidi = null;
      selectedSongIdx = Number(el.dataset.bsong);
      ddrError = "";
      render();
    };
  });
  root.querySelectorAll<HTMLElement>("[data-bdiff]").forEach((el) => {
    el.onclick = () => {
      ddrDifficulty = el.dataset.bdiff as Difficulty;
      render();
    };
  });

  const fileInput = document.getElementById("brawl-midi-upload") as HTMLInputElement;
  fileInput.onchange = async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const parsed = parseMidiBuffer(buf);
      customMidi = { title: file.name.replace(/\.midi?$/i, "").toUpperCase(), parsed };
      ddrError = "";
      render();
    } catch (err) {
      ddrError = err instanceof Error ? err.message : "Failed to parse MIDI file";
      render();
    }
  };

  document.getElementById("brawl-play")!.onclick = async () => {
    ddrError = "";
    if (customMidi) {
      launchRhythmBrawl(customMidi.parsed, customMidi.title);
      return;
    }
    const song = DDR_SONGS[selectedSongIdx];
    ddrLoading = true;
    render();
    try {
      const res = await fetch(song.url);
      if (!res.ok) throw new Error(`HTTP ${res.status} loading ${song.url}`);
      const buf = await res.arrayBuffer();
      const parsed = parseMidiBuffer(buf);
      ddrLoading = false;
      launchRhythmBrawl(parsed, song.title);
    } catch (err) {
      ddrLoading = false;
      ddrError = err instanceof Error ? err.message : "Failed to load MIDI";
      render();
    }
  };
}

function launchRhythmBrawl(midi: ParsedMidi, title: string): void {
  stopAllGames();
  view = "brawl_game";
  root.innerHTML = `
    <div class="game-shell">
      <canvas class="game-canvas" id="brawl-canvas"></canvas>
      <div class="hud-bar" style="top:68px;">
        <button class="btn small" id="b-exit">← MENU</button>
        <button class="btn small gold" id="b-retry">↻ RESTART</button>
      </div>
      <div id="brawl-results-slot"></div>
    </div>
  `;

  const canvas = document.getElementById("brawl-canvas") as HTMLCanvasElement;
  const resize = () => {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
  };
  resize();
  window.addEventListener("resize", resize);

  brawlEngine = new RhythmBrawlEngine(canvas);
  brawlEngine.onFinish = (res: BrawlResult) => {
    const slot = document.getElementById("brawl-results-slot");
    if (!slot) return;
    slot.innerHTML = `
      <div class="results-modal">
        <div class="panel" style="max-width:520px;text-align:center;">
          <span class="badge gold">${res.failed ? "NEXUS DESTROYED" : `NEXUS PROTECTED (${Math.ceil(res.nexusHp)}% HP)`}</span>
          <div style="font-size:2.4rem;font-weight:900;color:var(--gold);margin:10px 0;">
            ${res.teamScore.toLocaleString()} PTS
          </div>
          <div style="color:var(--muted);font-weight:700;margin-bottom:14px;">
            MAX TEAM COMBO: ${res.teamMaxCombo}
          </div>
          <div class="row" style="justify-content:center;margin-bottom:16px;">
            ${res.players
              .map(
                (p) => `
              <div class="choice-card" style="flex:1;min-width:190px;text-align:left;">
                <div style="font-weight:900;color:${FIGHTERS[p.fighterId].accentColor};">${p.roleLabel}</div>
                <div style="font-size:1.1rem;font-weight:800;margin:4px 0;">${p.score.toLocaleString()} pts</div>
                <div style="font-size:0.78rem;color:var(--muted);">
                  MARV ${p.counts.MARVELOUS} · PERF ${p.counts.PERFECT} · MISS ${p.counts.MISS}
                </div>
              </div>
            `
              )
              .join("")}
          </div>
          <div class="row" style="justify-content:center;">
            <button class="btn gold" id="bres-retry">PLAY AGAIN</button>
            <button class="btn" id="bres-menu">BACK TO MENU</button>
          </div>
        </div>
      </div>
    `;
    document.getElementById("bres-retry")!.onclick = () => launchRhythmBrawl(midi, title);
    document.getElementById("bres-menu")!.onclick = () => {
      window.removeEventListener("resize", resize);
      stopAllGames();
      view = "brawl_menu";
      render();
    };
  };

  document.getElementById("b-exit")!.onclick = () => {
    window.removeEventListener("resize", resize);
    stopAllGames();
    view = "brawl_menu";
    render();
  };
  document.getElementById("b-retry")!.onclick = () => {
    document.getElementById("brawl-results-slot")!.innerHTML = "";
    brawlEngine?.start(midi, title, ddrDifficulty, brawlTwoPlayer, p1Fighter, p2Fighter);
  };

  brawlEngine.start(midi, title, ddrDifficulty, brawlTwoPlayer, p1Fighter, p2Fighter);
}

// ============================================================================
// 2. STICKMAN MELEE MENU & ONLINE LOBBY
// ============================================================================
function renderMeleeMenu(): void {
  stopAllGames();
  leaveOnlineRoom();
  root.innerHTML = `
    <div class="screen">
      <div class="panel">
        <div class="row" style="justify-content:space-between;margin-bottom:14px;">
          <div>
            <span class="badge red">STICKMAN MELEE MVP</span>
            <h1 style="font-size:1.9rem;font-weight:900;font-style:italic;margin-top:4px;">SELECT FIGHTER &amp; MODE</h1>
          </div>
          <button class="btn small" id="back-hub">← ARCADE HUB</button>
        </div>

        <div style="font-size:0.78rem;color:var(--cyan);font-weight:800;letter-spacing:0.1em;">P1 FIGHTER</div>
        <div class="fighter-grid">
          ${FIGHTER_LIST.map((id) => {
            const f = FIGHTERS[id];
            return `
              <div class="choice-card ${p1Fighter === id ? "selected" : ""}" data-p1="${id}">
                <div style="color:${f.accentColor};font-weight:900;font-size:1.15rem;">${f.name}</div>
                <div style="font-size:0.72rem;color:#cbd5e1;font-weight:700;margin-top:2px;">${f.archetype}</div>
                <div style="font-size:0.76rem;color:var(--muted);margin-top:6px;">${f.tagline}</div>
              </div>
            `;
          }).join("")}
        </div>

        <div style="font-size:0.78rem;color:var(--red);font-weight:800;letter-spacing:0.1em;margin-top:10px;">P2 / DUMMY FIGHTER</div>
        <div class="row" style="margin:8px 0 14px;">
          ${FIGHTER_LIST.map((id) => {
            const f = FIGHTERS[id];
            return `<button class="btn small ${p2Fighter === id ? "primary" : ""}" data-p2="${id}">${f.name}</button>`;
          }).join("")}
          <span style="margin-left:auto;font-size:0.78rem;color:var(--muted);font-weight:800;">STAGE:</span>
          ${STAGE_LIST.map((sid) => {
            const s = STAGES[sid];
            return `<button class="btn small ${selectedStage === sid ? "cyan" : ""}" data-stage="${sid}">${s.name}</button>`;
          }).join("")}
        </div>

        <div class="row" style="margin-top:14px;padding-top:14px;border-top:1px solid var(--border);">
          <button class="btn primary" id="btn-quick">⚡ ONLINE QUICK MATCH</button>
          <button class="btn cyan" id="btn-create">CREATE ROOM</button>
          <input class="input" id="room-input" placeholder="ROOM CODE" maxlength="8" />
          <button class="btn" id="btn-join">JOIN</button>
        </div>

        <div class="row" style="margin-top:10px;">
          <button class="btn" id="btn-training">🎯 TRAINING MODE (HITBOXES &amp; FRAME DATA)</button>
          <button class="btn" id="btn-local2p">👥 LOCAL 2P (SHARED KEYBOARD)</button>
        </div>

        <div class="controls-hint">
          <b>1P GameCube-on-QWERTY:</b> Stick <b>W/A/S/D</b> · <b>[X/Y] Jump: I / SPACE</b> (tap = Short Hop, hold = Full Hop) ·
          <b>[A] Attack: J</b> · <b>[B] Special: K</b> · <b>[L/R] Shield / Wavedash / L-Cancel: L</b> · <b>[Z] Grab: U</b> · Tilt Mod <b>SHIFT</b><br/>
          <b>Melee Tech:</b> <b>Wavedash</b> = I/SPACE → A/D + L · <b>L-Cancel</b> = tap L right before landing an aerial ·
          <b>Blitz Shine</b> = S + K (Frame 1 active, Jump-Cancelable on Frame 4!)<br/>
          <b>Local 2P:</b> P1 uses <b>WASD + SPACE + F[A] / G[B] / H[L] / R[Z]</b> · P2 uses <b>Arrows + I/M + J[A] / K[B] / L[L] / U[Z]</b>
        </div>
      </div>
    </div>
  `;

  document.getElementById("back-hub")!.onclick = () => {
    view = "hub";
    render();
  };

  root.querySelectorAll<HTMLElement>("[data-p1]").forEach((el) => {
    el.onclick = () => {
      p1Fighter = el.dataset.p1 as FighterId;
      render();
    };
  });
  root.querySelectorAll<HTMLElement>("[data-p2]").forEach((el) => {
    el.onclick = () => {
      p2Fighter = el.dataset.p2 as FighterId;
      render();
    };
  });
  root.querySelectorAll<HTMLElement>("[data-stage]").forEach((el) => {
    el.onclick = () => {
      selectedStage = el.dataset.stage as StageId;
      render();
    };
  });

  document.getElementById("btn-training")!.onclick = () => {
    meleeMode = "training";
    showHitboxes = true;
    showFrameData = true;
    startOfflineMelee(true);
  };

  document.getElementById("btn-local2p")!.onclick = () => {
    meleeMode = "local2p";
    showHitboxes = false;
    showFrameData = false;
    startOfflineMelee(false);
  };

  document.getElementById("btn-create")!.onclick = () => {
    connectToRoom(createRandomRoomCode());
  };

  document.getElementById("btn-join")!.onclick = () => {
    const val = (document.getElementById("room-input") as HTMLInputElement).value.trim().toUpperCase();
    if (val.length >= 3) connectToRoom(val);
  };

  document.getElementById("btn-quick")!.onclick = () => {
    onlineStatus = "SEARCHING FOR OPPONENT ON CLOUDFLARE EDGE...";
    roomCode = "MATCHMAKING";
    view = "melee_lobby";
    render();
    cancelQuickMatch = joinQuickMatch(
      (matchedCode) => {
        cancelQuickMatch = null;
        connectToRoom(matchedCode);
      },
      (err) => {
        onlineStatus = err;
        render();
      }
    );
  };
}

function connectToRoom(code: string): void {
  leaveOnlineRoom();
  roomCode = code.toUpperCase();
  onlineStatus = "CONNECTING TO ROOM...";
  view = "melee_lobby";
  render();

  roomClient = new MatchRoomClient(roomCode, {
    onJoined: (slot, stage, players) => {
      localSlot = slot;
      selectedStage = stage;
      roomPlayers = players;
      onlineStatus = players.length < 2 ? `WAITING FOR OPPONENT — SHARE CODE: ${roomCode}` : "OPPONENT CONNECTED! SELECT FIGHTER & READY UP.";
      roomClient?.sendSelect(p1Fighter, selectedStage, false);
      render();
    },
    onRoomState: (stage, players) => {
      selectedStage = stage;
      roomPlayers = players;
      if (view === "melee_lobby") {
        onlineStatus = players.length < 2 ? `WAITING FOR OPPONENT — SHARE CODE: ${roomCode}` : "BOTH PLAYERS IN ROOM! CLICK READY TO FIGHT.";
        render();
      }
    },
    onStartMatch: (p0F, p1F, stage) => {
      p1Fighter = p0F;
      p2Fighter = p1F;
      selectedStage = stage;
      meleeMode = "online";
      showHitboxes = false;
      showFrameData = false;
      startOnlineMelee(p0F, p1F, stage);
    },
    onRemoteInput: (frame, input) => {
      rollbackSession?.receiveRemoteInput(frame, input);
    },
    onOpponentLeft: () => {
      onlineStatus = "OPPONENT DISCONNECTED.";
      if (view === "melee_game") {
        stopAllGames();
        view = "melee_lobby";
      }
      render();
    },
    onPingUpdate: (ms) => {
      pingMs = ms;
    },
    onError: (msg) => {
      onlineStatus = msg;
      render();
    },
  });
}

function renderMeleeLobby(): void {
  root.innerHTML = `
    <div class="screen">
      <div class="panel" style="max-width:660px;">
        <div class="row" style="justify-content:space-between;margin-bottom:12px;">
          <div>
            <span class="badge red">ONLINE ROLLBACK LOBBY</span>
            <h2 style="font-size:1.7rem;font-weight:900;margin-top:4px;">ROOM: <span style="color:var(--cyan);">${roomCode}</span></h2>
          </div>
          <button class="btn small" id="leave-room">← LEAVE</button>
        </div>
        <p style="color:var(--gold);font-weight:700;margin-bottom:14px;">${onlineStatus}</p>

        <div class="row" style="margin-bottom:14px;">
          ${[0, 1]
            .map((s) => {
              const p = roomPlayers.find((x) => x.slot === s);
              return `
                <div class="choice-card" style="flex:1;min-width:220px;">
                  <div style="font-weight:900;color:${s === 0 ? "var(--cyan)" : "var(--red)"};">
                    PLAYER ${s + 1} ${s === localSlot ? "(YOU)" : ""}
                  </div>
                  <div style="margin-top:6px;font-size:1.05rem;font-weight:800;">
                    ${p ? FIGHTERS[p.fighterId].name : "Waiting..."}
                  </div>
                  <div style="margin-top:4px;font-size:0.78rem;color:${p?.ready ? "#22c55e" : "var(--muted)"};">
                    ${p ? (p.ready ? "✔ READY" : "Selecting...") : "Open Slot"}
                  </div>
                </div>
              `;
            })
            .join("")}
        </div>

        <div class="row" style="margin-bottom:14px;">
          ${FIGHTER_LIST.map((id) => `<button class="btn small ${p1Fighter === id ? "cyan" : ""}" data-pick="${id}">${FIGHTERS[id].name}</button>`).join("")}
          ${
            localSlot === 0
              ? STAGE_LIST.map((sid) => `<button class="btn small ${selectedStage === sid ? "primary" : ""}" data-st="${sid}">${STAGES[sid].name}</button>`).join("")
              : ""
          }
        </div>

        <button class="btn primary" id="toggle-ready" style="width:100%;">
          ${onlineReady ? "CANCEL READY" : "✔ READY FOR BATTLE"}
        </button>
      </div>
    </div>
  `;

  document.getElementById("leave-room")!.onclick = () => {
    stopAllGames();
    leaveOnlineRoom();
    view = "melee_menu";
    render();
  };

  root.querySelectorAll<HTMLElement>("[data-pick]").forEach((el) => {
    el.onclick = () => {
      p1Fighter = el.dataset.pick as FighterId;
      roomClient?.sendSelect(p1Fighter, selectedStage, onlineReady);
      render();
    };
  });
  root.querySelectorAll<HTMLElement>("[data-st]").forEach((el) => {
    el.onclick = () => {
      selectedStage = el.dataset.st as StageId;
      roomClient?.sendSelect(p1Fighter, selectedStage, onlineReady);
      render();
    };
  });
  document.getElementById("toggle-ready")!.onclick = () => {
    onlineReady = !onlineReady;
    roomClient?.sendSelect(p1Fighter, selectedStage, onlineReady);
    render();
  };
}

// ============================================================================
// 3. STICKMAN MELEE GAME LOOP (OFFLINE & ONLINE ROLLBACK)
// ============================================================================
function startOfflineMelee(training: boolean): void {
  stopAllGames();
  rollbackSession = null;
  meleeState = createGameState(p1Fighter, p2Fighter, selectedStage, training);
  view = "melee_game";
  renderMeleeGame();
}

function startOnlineMelee(p0F: FighterId, p1F: FighterId, stage: StageId): void {
  stopAllGames();
  rollbackSession = new RollbackSession(p0F, p1F, stage, localSlot, 1);
  meleeState = rollbackSession.state;
  view = "melee_game";
  renderMeleeGame();
}

function renderMeleeGame(): void {
  root.innerHTML = `
    <div class="game-shell">
      <canvas class="game-canvas" id="melee-canvas"></canvas>
      <div class="hud-bar">
        <button class="btn small" id="m-exit">← MENU</button>
        <button class="btn small ${showHitboxes ? "cyan" : ""}" id="m-hb">HITBOXES</button>
        <button class="btn small ${showFrameData ? "cyan" : ""}" id="m-fd">FRAME DATA</button>
        ${
          meleeMode === "training"
            ? `<select id="m-dummy" class="btn small" style="text-transform:uppercase;">
                ${(["stand", "shield", "jump", "recover", "spar"] as DummyMode[])
                  .map((m) => `<option value="${m}" ${dummyMode === m ? "selected" : ""}>DUMMY: ${m}</option>`)
                  .join("")}
               </select>
               <button class="btn small" id="m-reset">RESET</button>`
            : `<button class="btn small primary" id="m-rematch">REMATCH</button>`
        }
      </div>
    </div>
  `;

  const canvas = document.getElementById("melee-canvas") as HTMLCanvasElement;
  const ctx = canvas.getContext("2d")!;
  const resize = () => {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
  };
  resize();
  window.addEventListener("resize", resize);

  document.getElementById("m-exit")!.onclick = () => {
    window.removeEventListener("resize", resize);
    stopAllGames();
    leaveOnlineRoom();
    view = "melee_menu";
    render();
  };
  document.getElementById("m-hb")!.onclick = () => {
    showHitboxes = !showHitboxes;
    document.getElementById("m-hb")!.classList.toggle("cyan", showHitboxes);
  };
  document.getElementById("m-fd")!.onclick = () => {
    showFrameData = !showFrameData;
    document.getElementById("m-fd")!.classList.toggle("cyan", showFrameData);
  };
  const dummyEl = document.getElementById("m-dummy") as HTMLSelectElement | null;
  if (dummyEl) {
    dummyEl.onchange = () => {
      dummyMode = dummyEl.value as DummyMode;
    };
  }
  const resetEl = document.getElementById("m-reset");
  if (resetEl) {
    resetEl.onclick = () => {
      meleeState = createGameState(p1Fighter, p2Fighter, selectedStage, true);
    };
  }
  const rematchEl = document.getElementById("m-rematch");
  if (rematchEl) {
    rematchEl.onclick = () => {
      if (meleeMode === "online") {
        roomClient?.sendRematch();
      } else {
        meleeState = createGameState(p1Fighter, p2Fighter, selectedStage, false);
      }
    };
  }

  keyboard.attach();

  let lastTime = performance.now();
  let accumulator = 0;

  const loop = (now: number) => {
    const dt = Math.min(0.1, (now - lastTime) / 1000);
    lastTime = now;
    accumulator += dt;

    while (accumulator >= FIXED_DT) {
      accumulator -= FIXED_DT;

      if (meleeMode === "online" && rollbackSession) {
        if (!rollbackSession.shouldStall()) {
          const localInput = keyboard.readSinglePlayer();
          const pkt = rollbackSession.recordLocalInput(localInput);
          roomClient?.sendInput(pkt.frame, pkt.input);
          const events = rollbackSession.advanceFrame();
          meleeState = rollbackSession.state;
          meleeRenderer.consumeEvents(events);
          arcadeSfx.playEvents(events);
        }
      } else if (meleeState) {
        let inputs: [number, number];
        if (meleeMode === "training") {
          const p1In = keyboard.readSinglePlayer();
          const p2In = computeDummyInput(meleeState, 1, dummyMode);
          inputs = [p1In, p2In];
        } else {
          inputs = keyboard.readLocal2P();
        }
        stepGame(meleeState, inputs);
        meleeRenderer.consumeEvents(meleeState.events);
        arcadeSfx.playEvents(meleeState.events);
      }
    }

    if (meleeState) {
      meleeRenderer.render(ctx, meleeState, {
        showHitboxes,
        showFrameData,
        pingMs: meleeMode === "online" ? pingMs : undefined,
        rollbacks: rollbackSession?.stats.rollbackCount,
      });
    }

    meleeRaf = requestAnimationFrame(loop);
  };

  meleeRaf = requestAnimationFrame(loop);
}

// ============================================================================
// 4. NEON STEP DDR MENU & GAMEPLAY (PUBLIC DOMAIN MIDI)
// ============================================================================
function renderDdrMenu(): void {
  stopAllGames();
  root.innerHTML = `
    <div class="screen ddr-bg">
      <div class="panel">
        <div class="row" style="justify-content:space-between;margin-bottom:12px;">
          <div>
            <span class="badge purple">NEON STEP DDR MVP · PUBLIC DOMAIN MIDI</span>
            <h1 style="font-size:1.9rem;font-weight:900;font-style:italic;margin-top:4px;">SELECT TRACK &amp; DIFFICULTY</h1>
          </div>
          <button class="btn small" id="ddr-back">← ARCADE HUB</button>
        </div>

        <div class="song-list">
          ${DDR_SONGS.map(
            (s, i) => `
            <div class="song-item ${!customMidi && selectedSongIdx === i ? "selected" : ""}" data-song="${i}">
              <div>
                <div style="font-weight:900;color:${s.accent};font-size:1.05rem;">${s.title}</div>
                <div style="font-size:0.78rem;color:var(--muted);margin-top:2px;">${s.composer} · ${s.vibe}</div>
              </div>
              <span style="font-size:0.72rem;color:#cbd5e1;font-weight:700;">${s.license}</span>
            </div>
          `
          ).join("")}
          ${
            customMidi
              ? `<div class="song-item selected">
                  <div>
                    <div style="font-weight:900;color:var(--cyan);">CUSTOM MIDI: ${customMidi.title}</div>
                    <div style="font-size:0.78rem;color:var(--muted);">${customMidi.parsed.notes.length} notes · ${customMidi.parsed.bpm} BPM</div>
                  </div>
                  <span class="badge purple">LOADED</span>
                </div>`
              : ""
          }
        </div>

        <div class="row" style="margin-top:14px;">
          <span style="font-size:0.8rem;font-weight:800;color:var(--muted);">DIFFICULTY:</span>
          ${(["easy", "normal", "insane"] as Difficulty[])
            .map(
              (d) =>
                `<button class="btn small ${ddrDifficulty === d ? "purple" : ""}" data-diff="${d}">${d.toUpperCase()}</button>`
            )
            .join("")}
          <label class="btn small cyan" style="margin-left:auto;cursor:pointer;">
            📂 LOAD ANY .MID FILE
            <input type="file" id="midi-upload" accept=".mid,.midi" style="display:none;" />
          </label>
        </div>

        ${ddrError ? `<p style="color:var(--red);margin-top:10px;font-weight:700;">${ddrError}</p>` : ""}

        <button class="btn purple" id="ddr-play" style="width:100%;margin-top:16px;font-size:1.05rem;" ${ddrLoading ? "disabled" : ""}>
          ${ddrLoading ? "LOADING MIDI..." : "▶ START SONG"}
        </button>

        <div class="controls-hint">
          <b>Controls:</b> 4-Key Lanes <b>D · F · J · K</b> or <b>Arrow Keys (← ↓ ↑ →)</b><br/>
          <b>Timing Windows:</b> MARVELOUS (±32ms) · PERFECT (±62ms) · GREAT (±100ms) · GOOD (±140ms)
        </div>
      </div>
    </div>
  `;

  document.getElementById("ddr-back")!.onclick = () => {
    view = "hub";
    render();
  };

  root.querySelectorAll<HTMLElement>("[data-song]").forEach((el) => {
    el.onclick = () => {
      customMidi = null;
      selectedSongIdx = Number(el.dataset.song);
      ddrError = "";
      render();
    };
  });

  root.querySelectorAll<HTMLElement>("[data-diff]").forEach((el) => {
    el.onclick = () => {
      ddrDifficulty = el.dataset.diff as Difficulty;
      render();
    };
  });

  const fileInput = document.getElementById("midi-upload") as HTMLInputElement;
  fileInput.onchange = async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const parsed = parseMidiBuffer(buf);
      customMidi = { title: file.name.replace(/\.midi?$/i, "").toUpperCase(), parsed };
      ddrError = "";
      render();
    } catch (err) {
      ddrError = err instanceof Error ? err.message : "Failed to parse MIDI file";
      render();
    }
  };

  document.getElementById("ddr-play")!.onclick = async () => {
    ddrError = "";
    if (customMidi) {
      launchDdrGame(customMidi.parsed, customMidi.title);
      return;
    }
    const song = DDR_SONGS[selectedSongIdx];
    ddrLoading = true;
    render();
    try {
      const res = await fetch(song.url);
      if (!res.ok) throw new Error(`HTTP ${res.status} loading ${song.url}`);
      const buf = await res.arrayBuffer();
      const parsed = parseMidiBuffer(buf);
      ddrLoading = false;
      launchDdrGame(parsed, song.title);
    } catch (err) {
      ddrLoading = false;
      ddrError = err instanceof Error ? err.message : "Failed to load MIDI";
      render();
    }
  };
}

function launchDdrGame(midi: ParsedMidi, title: string): void {
  stopAllGames();
  view = "ddr_game";
  root.innerHTML = `
    <div class="game-shell">
      <canvas class="game-canvas" id="ddr-canvas"></canvas>
      <div class="hud-bar" style="top:66px;">
        <button class="btn small" id="d-exit">← SONGS</button>
        <button class="btn small purple" id="d-retry">↻ RESTART</button>
      </div>
      <div id="ddr-results-slot"></div>
    </div>
  `;

  const canvas = document.getElementById("ddr-canvas") as HTMLCanvasElement;
  const resize = () => {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
  };
  resize();
  window.addEventListener("resize", resize);

  ddrEngine = new DdrGameEngine(canvas);
  ddrEngine.onFinish = (stats: DdrStats) => {
    const slot = document.getElementById("ddr-results-slot");
    if (!slot || !ddrEngine) return;
    const grade = ddrEngine.getGrade();
    const acc = ddrEngine.getAccuracy().toFixed(1);
    slot.innerHTML = `
      <div class="results-modal">
        <div class="panel" style="max-width:440px;text-align:center;">
          <span class="badge purple">${stats.failed ? "TRACK FAILED" : "STAGE CLEAR"}</span>
          <div style="font-size:4.5rem;font-weight:900;color:${grade === "S" ? "var(--cyan)" : grade === "F" ? "var(--red)" : "var(--gold)"};line-height:1.1;margin:8px 0;">
            ${grade}
          </div>
          <div style="font-size:1.5rem;font-weight:900;">${stats.score.toLocaleString()} PTS</div>
          <div style="color:var(--muted);font-weight:700;margin-bottom:14px;">ACCURACY ${acc}% · MAX COMBO ${stats.maxCombo}</div>
          <div style="display:grid;grid-template-columns:repeat(2,1fr);gap:6px;text-align:left;background:#090a12;padding:12px;border-radius:10px;font-size:0.85rem;margin-bottom:16px;">
            <div style="color:#00e5ff;">MARVELOUS: <b>${stats.counts.MARVELOUS}</b></div>
            <div style="color:#ffe066;">PERFECT: <b>${stats.counts.PERFECT}</b></div>
            <div style="color:#22c55e;">GREAT: <b>${stats.counts.GREAT}</b></div>
            <div style="color:#a855f7;">GOOD: <b>${stats.counts.GOOD}</b></div>
            <div style="color:#ef4444;">MISS: <b>${stats.counts.MISS}</b></div>
          </div>
          <div class="row" style="justify-content:center;">
            <button class="btn purple" id="res-retry">PLAY AGAIN</button>
            <button class="btn" id="res-menu">SONG SELECT</button>
          </div>
        </div>
      </div>
    `;
    document.getElementById("res-retry")!.onclick = () => launchDdrGame(midi, title);
    document.getElementById("res-menu")!.onclick = () => {
      window.removeEventListener("resize", resize);
      stopAllGames();
      view = "ddr_menu";
      render();
    };
  };

  document.getElementById("d-exit")!.onclick = () => {
    window.removeEventListener("resize", resize);
    stopAllGames();
    view = "ddr_menu";
    render();
  };
  document.getElementById("d-retry")!.onclick = () => {
    document.getElementById("ddr-results-slot")!.innerHTML = "";
    ddrEngine?.start(midi, title, ddrDifficulty);
  };

  ddrEngine.start(midi, title, ddrDifficulty);
}

// Initial render
render();
