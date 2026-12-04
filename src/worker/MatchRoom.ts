import { DurableObject } from "cloudflare:workers";

interface PlayerAttachment {
  slot: 0 | 1;
  fighterId: string;
  ready: boolean;
}

export class MatchRoom extends DurableObject {
  private stageId = "obsidian_arena";

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("Expected WebSocket upgrade", { status: 426 });
    }

    const sockets = this.ctx.getWebSockets();
    const takenSlots = new Set<number>();
    for (const ws of sockets) {
      const att = ws.deserializeAttachment() as PlayerAttachment | null;
      if (att) takenSlots.add(att.slot);
    }

    let slot: 0 | 1 | -1 = -1;
    if (!takenSlots.has(0)) slot = 0;
    else if (!takenSlots.has(1)) slot = 1;

    if (slot === -1) {
      return new Response("Room is full", { status: 409 });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    const attachment: PlayerAttachment = {
      slot,
      fighterId: slot === 0 ? "blitz" : "kensei",
      ready: false,
    };

    this.ctx.acceptWebSocket(server);
    server.serializeAttachment(attachment);

    // Notify this player of their slot and current room state
    server.send(
      JSON.stringify({
        type: "joined",
        slot,
        stageId: this.stageId,
        players: this.getPlayersSummary(),
      })
    );

    // Notify everyone of updated roster
    this.broadcast({
      type: "room_state",
      stageId: this.stageId,
      players: this.getPlayersSummary(),
    });

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== "string") return;
    const att = ws.deserializeAttachment() as PlayerAttachment | null;
    if (!att) return;

    let data: Record<string, unknown>;
    try {
      data = JSON.parse(message) as Record<string, unknown>;
    } catch {
      return;
    }

    switch (data.type) {
      case "ping": {
        ws.send(JSON.stringify({ type: "pong", t: data.t }));
        break;
      }
      case "select": {
        if (typeof data.fighterId === "string") {
          att.fighterId = data.fighterId;
        }
        if (typeof data.stageId === "string" && att.slot === 0) {
          this.stageId = data.stageId;
        }
        if (typeof data.ready === "boolean") {
          att.ready = data.ready;
        }
        ws.serializeAttachment(att);

        const players = this.getPlayersSummary();
        this.broadcast({
          type: "room_state",
          stageId: this.stageId,
          players,
        });

        // If both players are present and ready, start match!
        if (players.length === 2 && players[0].ready && players[1].ready) {
          // Reset ready flags for potential rematch
          for (const sock of this.ctx.getWebSockets()) {
            const a = sock.deserializeAttachment() as PlayerAttachment | null;
            if (a) {
              a.ready = false;
              sock.serializeAttachment(a);
            }
          }
          const p0 = players.find((p) => p.slot === 0)!;
          const p1 = players.find((p) => p.slot === 1)!;
          this.broadcast({
            type: "start_match",
            p0Fighter: p0.fighterId,
            p1Fighter: p1.fighterId,
            stageId: this.stageId,
          });
        }
        break;
      }
      case "input": {
        // Ultra-low-latency relay of rollback input packet to opponent
        const payload = JSON.stringify({
          type: "input",
          slot: att.slot,
          frame: data.frame,
          input: data.input,
        });
        for (const other of this.ctx.getWebSockets()) {
          if (other !== ws) {
            other.send(payload);
          }
        }
        break;
      }
      case "rematch": {
        att.ready = true;
        ws.serializeAttachment(att);
        const players = this.getPlayersSummary();
        this.broadcast({
          type: "room_state",
          stageId: this.stageId,
          players,
        });
        if (players.length === 2 && players[0].ready && players[1].ready) {
          for (const sock of this.ctx.getWebSockets()) {
            const a = sock.deserializeAttachment() as PlayerAttachment | null;
            if (a) {
              a.ready = false;
              sock.serializeAttachment(a);
            }
          }
          const p0 = players.find((p) => p.slot === 0)!;
          const p1 = players.find((p) => p.slot === 1)!;
          this.broadcast({
            type: "start_match",
            p0Fighter: p0.fighterId,
            p1Fighter: p1.fighterId,
            stageId: this.stageId,
          });
        }
        break;
      }
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    const att = ws.deserializeAttachment() as PlayerAttachment | null;
    this.broadcast(
      {
        type: "opponent_left",
        slot: att?.slot ?? -1,
        players: this.getPlayersSummary().filter((p) => p.slot !== att?.slot),
      },
      ws
    );
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    ws.close(1011, "WebSocket error");
  }

  private getPlayersSummary(): PlayerAttachment[] {
    const list: PlayerAttachment[] = [];
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as PlayerAttachment | null;
      if (att) list.push(att);
    }
    return list.sort((a, b) => a.slot - b.slot);
  }

  private broadcast(payload: unknown, exclude?: WebSocket): void {
    const str = JSON.stringify(payload);
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === exclude) continue;
      try {
        ws.send(str);
      } catch {
        // Ignore closed socket
      }
    }
  }
}
