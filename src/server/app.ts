import { Hono } from "hono";
import type { Database } from "bun:sqlite";
import { countEvents, createGame, flagMove, latestGameId, loadGame, saveMove, startSession } from "./db";
import type { Random } from "./engine/dice";
import { moveRefusal } from "./engine/record";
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
      // The message is written for the player (what's wrong and what to do); a technical cause goes to the log.
      const error = e instanceof Error ? e : new Error(String(e));
      console.error(`Move on game ${id} failed: ${error.message}${error.cause ? ` (${error.cause})` : ""}`);
      return c.json({ error: error.message }, 502);
    }

    // The game master judged its proposals against the record it was given, so save only if that is still
    // the record: no other move has landed (or killed the character) while this one waited.
    const landed = db.transaction(() => {
      if (loadGame(db, id)!.moves.length !== game.moves.length) return false;
      saveMove(db, id, { action, ...turn });
      return true;
    })();
    if (!landed) return c.json({ error: "The story moved on while the game master was answering. Send your action again." }, 409);
    return c.json(loadGame(db, id));
  });

  // "New session": the story and record carry on unchanged; moves from now on count toward the new session.
  app.post("/api/games/:id/sessions", (c) => {
    const id = Number(c.req.param("id"));
    if (!loadGame(db, id)) return c.json({ error: "No such game." }, 404);
    startSession(db, id);
    return c.json(loadGame(db, id));
  });

  // "That's wrong" on one move, with an optional note. The record is not touched.
  app.post("/api/games/:id/moves/:seq/flag", async (c) => {
    const id = Number(c.req.param("id"));
    const note = await textField(c.req.raw, "note");
    if (!flagMove(db, id, Number(c.req.param("seq")), note)) return c.json({ error: "No such move." }, 404);
    return c.json(loadGame(db, id));
  });

  return app;
}
