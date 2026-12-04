import { MatchRoom } from "./MatchRoom";
import { Matchmaker } from "./Matchmaker";

export { MatchRoom, Matchmaker };

export interface Env {
  MATCH_ROOM: DurableObjectNamespace<MatchRoom>;
  MATCHMAKER: DurableObjectNamespace<Matchmaker>;
  ASSETS: Fetcher;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/api/health") {
      return Response.json({ ok: true, service: "stickman-melee-ddr" });
    }

    if (url.pathname === "/api/matchmake") {
      const stub = env.MATCHMAKER.getByName("global-queue");
      return stub.fetch(request);
    }

    const roomMatch = url.pathname.match(/^\/api\/room\/([A-Za-z0-9_-]{3,16})$/);
    if (roomMatch) {
      const code = roomMatch[1].toUpperCase();
      const stub = env.MATCH_ROOM.getByName(`room-${code}`);
      return stub.fetch(request);
    }

    return env.ASSETS.fetch(request);
  },
};
