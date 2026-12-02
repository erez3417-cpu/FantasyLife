import { Hono } from "hono";
import type { Database } from "bun:sqlite";
import { countEvents, createGame, latestGameId, loadGame, saveMove } from "./db";
import type { Random } from "./engine/dice";
import { applyChanges, moveRefusal } from "./engine/record";
import { playTurn, type GmProvider } from "./gm";

// How much recent story the game master is given each move.
const STORY_MOVES = 10;

// The text field `key` of a JSON body, trimmed; "" when the body or the field is missing.
async function textField(req: Request, key: string): Promise<string> {
  const body = await req.json().catch(() => null);
  const value = body?.[key];
  return typeof value === "string" ? value.trim() : "";
}

// The API. Every route the UI calls lives under /api. /health answers once the app can serve.
// random is the dice's random source; tests pass a fixed one.
export function createApp(db: Database, gm: GmProvider, random: Random = Math.random): Hono {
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
    // Checked before the AI is asked, so a dead character never costs a call.
    const refusal = moveRefusal(game.record);
    if (refusal) return c.json({ error: refusal }, 409);
    const action = await textField(c.req.raw, "action");
    if (!action) return c.json({ error: "Type an action first." }, 400);

    let turn;
    try {
      const story = game.moves.slice(-STORY_MOVES).map((m) => ({ action: m.action, narration: m.narration }));
      turn = await playTurn(gm, { action, record: game.record, story }, random);
    } catch (e) {
      return c.json({ error: `The game master failed: ${e instanceof Error ? e.message : String(e)}` }, 502);
    }

    // Apply against the record as it is now, not as it was before the await, and save in the same transaction.
    // The character may have died while this move waited on the game master: then nothing is saved.
    const late = db.transaction(() => {
      const record = loadGame(db, id)!.record;
      const refusal = moveRefusal(record);
      if (refusal) return refusal;
      const { applied, refused } = applyChanges(record, turn.changes);
      saveMove(db, id, { action, roll: turn.roll, narration: turn.narration, applied, refused });
      return null;
    })();
    if (late) return c.json({ error: late }, 409);
    return c.json(loadGame(db, id));
  });

  return app;
}
