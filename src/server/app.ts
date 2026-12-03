import { Hono, type Context } from "hono";
import type { Database } from "bun:sqlite";
import { countEvents, createGame, flagMove, latestGameId, loadGame, saveMove, startSession, type GameView } from "./db";
import type { Random } from "./engine/dice";
import { moveRefusal, type Shortfall } from "./engine/record";
import { keepItems, playTurn, type GmProvider, type Turn } from "./gm";

// A settled move waiting for the player's answer, because it would use up an item for less than its effect.
export type MoveQuestion = { action: string; shortfalls: Shortfall[] };
// What every game route answers: the saved game, and the question waiting on it, if any.
export type GameState = GameView & { question: MoveQuestion | null };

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
  // Per game, the settled move waiting for an answer and how many moves were saved when it was played.
  // Held in memory, not saved: nothing about the move is saved until the player answers. A restart drops it,
  // and the player sends the action again.
  const pending = new Map<number, { action: string; turn: Turn; basedOn: number }>();
  const view = (id: number): GameState => {
    const waiting = pending.get(id);
    return { ...loadGame(db, id)!, question: waiting ? { action: waiting.action, shortfalls: waiting.turn.shortfalls } : null };
  };
  // The game master judged the move against the record after basedOn moves, so save it only if that is still the
  // record: no other move has landed (or killed the character) while it waited. Answers with the saved game.
  const save = (c: Context, id: number, basedOn: number, move: Parameters<typeof saveMove>[2]) => {
    const landed = db.transaction(() => {
      if (loadGame(db, id)!.moves.length !== basedOn) return false;
      saveMove(db, id, move);
      return true;
    })();
    if (!landed) return c.json({ error: "The story moved on while the game master was answering. Send your action again." }, 409);
    return c.json(view(id));
  };
  // A failed exchange with the game master: nothing is saved, and the player sees its message, which is written
  // for them (what's wrong and what to do); a technical cause goes to the log.
  const failed = (c: Context, id: number, e: unknown) => {
    const error = e instanceof Error ? e : new Error(String(e));
    console.error(`Move on game ${id} failed: ${error.message}${error.cause ? ` (${error.cause})` : ""}`);
    return c.json({ error: error.message }, 502);
  };
  app.get("/health", (c) => c.text("ok"));
  app.get("/api/events/count", (c) => c.json(countEvents(db)));

  app.post("/api/games", async (c) => {
    const name = await textField(c.req.raw, "name");
    if (!name) return c.json({ error: "The character needs a name." }, 400);
    return c.json(view(createGame(db, name)), 201);
  });

  app.get("/api/games/latest", (c) => {
    const id = latestGameId(db);
    return c.json(id === null ? null : view(id));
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
    pending.delete(id); // a new action replaces any question still open

    let turn;
    try {
      const story = game.moves.slice(-STORY_MOVES).map((m) => ({ action: m.action, narration: m.narration }));
      turn = await playTurn(gm, { action, record: game.record, story }, random);
    } catch (e) {
      return failed(c, id, e);
    }

    // A move that would waste an item is not saved yet: the player is asked first (see the answer route).
    if (turn.shortfalls.length > 0) {
      pending.set(id, { action, turn, basedOn: game.moves.length });
      return c.json(view(id));
    }
    return save(c, id, game.moves.length, { action, ...turn });
  });

  // The player's answer to the open question: "use" saves the move as proposed; "keep" asks the game master once
  // more to play it without the item uses that would be wasted, and saves that. Either way the move is saved once,
  // and if the game master fails, nothing is saved and the question is closed: the player sends the action again.
  app.post("/api/games/:id/moves/answer", async (c) => {
    const id = Number(c.req.param("id"));
    if (!loadGame(db, id)) return c.json({ error: "No such game." }, 404);
    const answer = await textField(c.req.raw, "answer");
    if (answer !== "use" && answer !== "keep") return c.json({ error: 'Answer "use" or "keep".' }, 400);
    const waiting = pending.get(id);
    if (!waiting) return c.json({ error: "That question is no longer open. Send your action again." }, 409);
    pending.delete(id); // taken before anything else, so a second answer can't save the move twice
    const { action, turn, basedOn } = waiting;
    if (answer === "use") return save(c, id, basedOn, { action, ...turn });
    let played;
    try {
      played = await keepItems(gm, turn);
    } catch (e) {
      return failed(c, id, e);
    }
    return save(c, id, basedOn, { action, ...played });
  });

  // "New session": the story and record carry on unchanged; moves from now on count toward the new session.
  app.post("/api/games/:id/sessions", (c) => {
    const id = Number(c.req.param("id"));
    if (!loadGame(db, id)) return c.json({ error: "No such game." }, 404);
    startSession(db, id);
    return c.json(view(id));
  });

  // "That's wrong" on one move, with an optional note. The record is not touched.
  app.post("/api/games/:id/moves/:seq/flag", async (c) => {
    const id = Number(c.req.param("id"));
    const note = await textField(c.req.raw, "note");
    if (!flagMove(db, id, Number(c.req.param("seq")), note)) return c.json({ error: "No such move." }, 404);
    return c.json(view(id));
  });

  return app;
}
