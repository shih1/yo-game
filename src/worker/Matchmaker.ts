import { DurableObject } from "cloudflare:workers";

function generateRoomCode(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(5);
  crypto.getRandomValues(bytes);
  let code = "";
  for (let i = 0; i < bytes.length; i++) {
    code += chars[bytes[i] % chars.length];
  }
  return code;
}

export class Matchmaker extends DurableObject {

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("Expected WebSocket upgrade", { status: 426 });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);

    const waiting = this.ctx.getWebSockets();
    if (waiting.length >= 2) {
      const p1 = waiting[0];
      const p2 = waiting[1];
      const roomCode = generateRoomCode();
      const msg = JSON.stringify({ type: "matched", roomCode });
      try {
        p1.send(msg);
        p2.send(msg);
      } catch {
        // Ignore if a socket closed mid-pair
      }
      p1.close(1000, "Matched");
      p2.close(1000, "Matched");
    } else {
      server.send(JSON.stringify({ type: "queued", waiting: waiting.length }));
    }

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (message === "ping") {
      ws.send("pong");
    }
  }

  async webSocketClose(): Promise<void> {
    // WebSocket Hibernation automatically removes closed sockets from getWebSockets()
  }
}
