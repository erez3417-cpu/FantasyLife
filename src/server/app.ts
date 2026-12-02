import { Hono } from "hono";
import type { Database } from "bun:sqlite";
import { countEvents, createGame, latestGameId, loadGame, saveMove } from "./db";
import { applyChanges } from "./engine/record";
import type { GmProvider } from "./gm";

// How much recent story the game master is given each move.
const STORY_MOVES = 10;

// The text field `key` of a JSON body, trimmed; "" when the body or the field is missing.
async function textField(req: Request, key: string): Promise<string> {
  const body = await req.json().catch(() => null);
  const value = body?.[key];
  return typeof value === "string" ? value.trim() : "";
}

// The API. Every route the UI calls lives under /api. /health answers once the app can serve.
export function createApp(db: Database, gm: GmProvider): Hono {
  const app = new Hono();
  app.get("/health", (c) => c.text("ok"));
  app.get("/api/events/count", (c) => c.json(countEvents(db)));

  app.post("/api/games", async (c) => {
    const name = await textField(c.req.raw, "name");
    if (!name) return c.json({ error: "The character needs a name." }, 400);
    return c.json(loadGame(db, createGame(db, name)), 201);
  });

  app.get("/api/games/latest", (c) => {
    const id = latestGameId(db);
    return c.json(id === null ? null : loadGame(db, id));
  });

  app.post("/api/games/:id/moves", async (c) => {
    const id = Number(c.req.param("id"));
    const game = loadGame(db, id);
    if (!game) return c.json({ error: "No such game." }, 404);
    const action = await textField(c.req.raw, "action");
    if (!action) return c.json({ error: "Type an action first." }, 400);

    let reply;
    try {
      const story = game.moves.slice(-STORY_MOVES).map((m) => ({ action: m.action, narration: m.narration }));
      reply = await gm.reply({ action, record: game.record, story });
    } catch (e) {
      return c.json({ error: `The game master failed: ${e instanceof Error ? e.message : String(e)}` }, 502);
    }

    // Apply against the record as it is now, not as it was before the await, and save in the same transaction.
    db.transaction(() => {
      const { applied, refused } = applyChanges(loadGame(db, id)!.record, reply.changes);
      saveMove(db, id, { action, narration: reply.narration, applied, refused });
    })();
    return c.json(loadGame(db, id));
  });

  return app;
}
