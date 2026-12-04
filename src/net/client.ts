import { FighterId, InputBits, StageId } from "../engine/types";

export interface RoomPlayerInfo {
  slot: 0 | 1;
  fighterId: FighterId;
  ready: boolean;
}

export interface RoomCallbacks {
  onJoined: (slot: 0 | 1, stageId: StageId, players: RoomPlayerInfo[]) => void;
  onRoomState: (stageId: StageId, players: RoomPlayerInfo[]) => void;
  onStartMatch: (p0Fighter: FighterId, p1Fighter: FighterId, stageId: StageId) => void;
  onRemoteInput: (frame: number, input: InputBits) => void;
  onOpponentLeft: () => void;
  onPingUpdate: (pingMs: number) => void;
  onError: (msg: string) => void;
}

function wsUrl(path: string): string {
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${location.host}${path}`;
}

export function joinQuickMatch(
  onMatched: (roomCode: string) => void,
  onError: (msg: string) => void
): () => void {
  const ws = new WebSocket(wsUrl("/api/matchmake"));
  ws.onmessage = (ev) => {
    try {
      const msg = JSON.parse(ev.data as string);
      if (msg.type === "matched" && typeof msg.roomCode === "string") {
        onMatched(msg.roomCode);
      }
    } catch {
      // ignore
    }
  };
  ws.onerror = () => onError("Could not connect to matchmaking server.");
  return () => {
    if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
      ws.close();
    }
  };
}

export class MatchRoomClient {
  private ws: WebSocket;
  private pingTimer: number | null = null;
  public pingMs = 0;

  constructor(roomCode: string, callbacks: RoomCallbacks) {
    this.ws = new WebSocket(wsUrl(`/api/room/${roomCode.toUpperCase()}`));

    this.ws.onopen = () => {
      this.pingTimer = window.setInterval(() => {
        if (this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify({ type: "ping", t: performance.now() }));
        }
      }, 1500);
    };

    this.ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data as string);
        switch (msg.type) {
          case "joined":
            callbacks.onJoined(msg.slot, msg.stageId, msg.players);
            break;
          case "room_state":
            callbacks.onRoomState(msg.stageId, msg.players);
            break;
          case "start_match":
            callbacks.onStartMatch(msg.p0Fighter, msg.p1Fighter, msg.stageId);
            break;
          case "input":
            callbacks.onRemoteInput(msg.frame, msg.input);
            break;
          case "opponent_left":
            callbacks.onOpponentLeft();
            break;
          case "pong":
            this.pingMs = Math.round(performance.now() - msg.t);
            callbacks.onPingUpdate(this.pingMs);
            break;
        }
      } catch {
        // ignore malformed packets
      }
    };

    this.ws.onerror = () => {
      callbacks.onError("Room connection failed. Check room code or server.");
    };
  }

  public sendSelect(fighterId: FighterId, stageId: StageId, ready: boolean): void {
    if (this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: "select", fighterId, stageId, ready }));
    }
  }

  public sendInput(frame: number, input: InputBits): void {
    if (this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: "input", frame, input }));
    }
  }

  public sendRematch(): void {
    if (this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: "rematch" }));
    }
  }

  public close(): void {
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING) {
      this.ws.close();
    }
  }
}

export function createRandomRoomCode(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 5; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}
