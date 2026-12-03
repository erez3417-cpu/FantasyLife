import { afterEach, beforeEach, expect, test } from "bun:test";
import { Database as SqliteFile } from "bun:sqlite";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Database } from "bun:sqlite";
import { createApp, type GameState } from "./app";
import { betStats, countEvents, createGame, flagMove, loadGame, openDb, saveMove, startSession, type GameView } from "./db";
import type { Random } from "./engine/dice";
import { MAX_HP, type Character, type ProposedChange } from "./engine/record";
import { providerFromEnv, type GmInput, type GmProvider } from "./gm";
import { claudeSubscription } from "./gm/claude";
import { fakeProvider } from "./gm/fake";

let dir: string;
let db: Database;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "app-test-"));
  db = openDb(join(dir, "app.db"));
});

afterEach(() => {
  db.close(); // close before deleting: Windows refuses to delete an open file
  rmSync(dir, { recursive: true, force: true });
});

test("health answers ok", async () => {
  const res = await createApp(db, fakeProvider).request("/health");
  expect(res.status).toBe(200);
  expect(await res.text()).toBe("ok");
});

// Runs `block` from inside a new empty temporary folder, which it is given. Every database the block hands to
// `opened` is closed before the folder is deleted, and the current folder is restored first: Windows refuses
// to delete an open file or the current folder.
function inTempFolder(block: (tmp: string, opened: (db: Database) => Database) => void) {
  const tmp = mkdtempSync(join(tmpdir(), "opendb-test-"));
  const before = process.cwd();
  const handles: Database[] = [];
  try {
    process.chdir(tmp);
    block(tmp, (handle) => (handles.push(handle), handle));
  } finally {
    for (const handle of handles) handle.close();
    process.chdir(before);
    rmSync(tmp, { recursive: true, force: true });
  }
}

test("openDb opens a database whose path has no folder part (DATA_DIR=.)", () => {
  inTempFolder((tmp, opened) => {
    const here = opened(openDb("app.db"));
    expect(createGame(here, "Mira")).toBeGreaterThan(0);
    expect(existsSync(join(tmp, "app.db"))).toBe(true);
  });
});

test("openDb opens a database in a folder that already exists, by relative and by absolute path", () => {
  inTempFolder((tmp, opened) => {
    mkdirSync("sub");
    const id = createGame(opened(openDb(join("sub", "app.db"))), "Mira");
    expect(loadGame(opened(openDb(join(tmp, "sub", "app.db"))), id)).not.toBeNull();
  });
});

test("openDb creates a folder that does not exist yet, by relative and by absolute path", () => {
  inTempFolder((tmp, opened) => {
    opened(openDb(join("fresh", "deeper", "app.db")));
    expect(existsSync(join(tmp, "fresh", "deeper", "app.db"))).toBe(true);
    opened(openDb(join(tmp, "other", "deeper", "app.db")));
    expect(existsSync(join(tmp, "other", "deeper", "app.db"))).toBe(true);
  });
});

test("openDb on :memory: creates no folder or file", () => {
  inTempFolder((tmp, opened) => {
    opened(openDb(":memory:"));
    expect(readdirSync(tmp)).toEqual([]);
  });
});

const ZERO_STATS = "sessions: 0\nmoves: 0\nflagged: 0\nflagged_per_100_moves: 0.0\nlongest_session_moves: 0";

// Runs `bun run stats` against DATA_DIR `dataDir`. Close every handle on its database first.
function stats(dataDir: string): string {
  const p = Bun.spawnSync(["bun", "scripts/stats.ts"], { env: { ...process.env, DATA_DIR: dataDir }, stdout: "pipe" });
  return p.stdout.toString().trim();
}

test("stats prints the five lines with zeros when there is no database at all, and creates none", () => {
  const empty = mkdtempSync(join(tmpdir(), "stats-test-"));
  try {
    expect(stats(empty)).toBe(ZERO_STATS);
    expect(existsSync(join(empty, "app.db"))).toBe(false);
  } finally {
    rmSync(empty, { recursive: true, force: true });
  }
});

test("stats prints the five lines with zeros on an empty database", () => {
  db.close();
  expect(stats(dir)).toBe(ZERO_STATS);
  db = openDb(join(dir, "app.db")); // afterEach closes this handle
});

// Saves `n` moves on the game, `apart` milliseconds apart (an hour unless given).
function play(id: number, n: number, apart = 3_600_000) {
  const record = loadGame(db, id)!.record;
  const from = new Date("2026-01-01T00:00:00Z").getTime();
  for (let i = 0; i < n; i++) {
    saveMove(db, id, { action: "I look", roll: null, narration: "Nothing stirs.", applied: [], refused: [], record }, new Date(from + i * apart));
  }
}

test("stats matches a hand count: game A 12 moves, New session twice, 30 moves with 1 flag; game B 25 moves; game C never played (counting session_started events would show 5 sessions, merging sessions across games 37 longest)", () => {
  const a = createGame(db, "Ayla");
  play(a, 12);
  startSession(db, a);
  startSession(db, a); // the session before this press holds no move
  play(a, 30);
  expect(flagMove(db, a, 20, "the goblin was already dead")).toBe(true);
  play(createGame(db, "Bran"), 25);
  createGame(db, "Cara"); // abandoned before its first move
  db.close();
  expect(stats(dir)).toBe("sessions: 3\nmoves: 67\nflagged: 1\nflagged_per_100_moves: 1.5\nlongest_session_moves: 30");
  db = openDb(join(dir, "app.db")); // afterEach closes this handle
});

test("stats on 3 moves, New session pressed twice in a row, then 1 move: 2 sessions", () => {
  const id = createGame(db, "Ayla");
  play(id, 3);
  startSession(db, id);
  startSession(db, id);
  play(id, 1);
  db.close();
  expect(stats(dir)).toBe("sessions: 2\nmoves: 4\nflagged: 0\nflagged_per_100_moves: 0.0\nlongest_session_moves: 3");
  db = openDb(join(dir, "app.db")); // afterEach closes this handle
});

test("a long pause between moves without a press stays in the same session", () => {
  const id = createGame(db, "Ayla");
  play(id, 3, 10 * 24 * 3_600_000); // ten days apart
  expect(loadGame(db, id)!.moves.map((m) => m.session)).toEqual([1, 1, 1]);
  db.close();
  expect(stats(dir)).toBe("sessions: 1\nmoves: 3\nflagged: 0\nflagged_per_100_moves: 0.0\nlongest_session_moves: 3");
  db = openDb(join(dir, "app.db")); // afterEach closes this handle
});

const post = (app: ReturnType<typeof createApp>, path: string, body: unknown) =>
  app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

async function startGame(app = createApp(db, fakeProvider)): Promise<GameState> {
  const res = await post(app, "/api/games", { name: "Ayla" });
  expect(res.status).toBe(201);
  return res.json();
}

test("starting a game gives a named character 10 hit points and three items", async () => {
  const game = await startGame();
  expect(game.record).toEqual({ character: { name: "Ayla", hp: 10, items: ["healing potion", "rope", "dagger"], dead: false } });
  expect(game.moves).toEqual([]);
  expect((await post(createApp(db, fakeProvider), "/api/games", { name: "  " })).status).toBe(400);
});

const potion = { kind: "use_item", item: "healing potion", hp: 3, consumed: true } as const;
const answer = (app: ReturnType<typeof createApp>, id: number, a: unknown) => post(app, `/api/games/${id}/moves/answer`, { answer: a });

test("at 10 / 10, a move that would use up the potion for nothing asks first, and saves nothing until answered", async () => {
  const app = createApp(db, fakeProvider);
  const before = await startGame(app);
  expect(before.question).toBeNull();
  const res = await post(app, `/api/games/${before.id}/moves`, { action: "I drink the potion" });
  expect(res.status).toBe(200);
  const asked: GameState = await res.json();
  expect(asked.question).toEqual({ action: "I drink the potion", shortfalls: [{ change: potion, effect: 0 }] });
  expect(asked.moves).toEqual([]);
  expect(asked.record).toEqual(before.record);
  expect(loadGame(db, before.id)!.moves).toEqual([]);
  expect(await latest(app)).toEqual(asked); // a reload still shows the question
});

test("at 10 / 10, a game master that notices the potion would be wasted and proposes nothing: the move is saved at once, with no question, and the potion kept", async () => {
  // Its claude-prompt.md instructions ask this; the blind fake above still proposes the potion, so the question stays the guarantee.
  const notices: GmProvider = {
    reply: (input) =>
      input.action.includes("potion") && input.record.character.hp === MAX_HP
        ? Promise.resolve({ narration: "You reach for the potion, but you're unhurt. Save it for later?", changes: [] })
        : fakeProvider.reply(input),
  };
  const app = createApp(db, notices);
  const before = await startGame(app);
  const res = await post(app, `/api/games/${before.id}/moves`, { action: "I drink the potion" });
  expect(res.status).toBe(200);
  const game: GameState = await res.json();
  expect(game.question).toBeNull();
  expect(game.moves).toMatchObject([{ seq: 1, action: "I drink the potion", applied: [], refused: [], kept: [], hp: null }]);
  expect(game.record).toEqual(before.record);
  expect(game.record.character.items).toContain("healing potion");
});

test('"Keep it" asks the game master once more and saves its new narration once: the potion stays and the move says it was kept', async () => {
  const asked: GmInput[] = [];
  const recording: GmProvider = { reply: (input) => (asked.push(input), fakeProvider.reply(input)) };
  const app = createApp(db, recording);
  const { id } = await startGame(app);
  await post(app, `/api/games/${id}/moves`, { action: "I drink the potion" });
  const res = await answer(app, id, "keep");
  expect(res.status).toBe(200);
  const game: GameState = await res.json();
  expect(game.question).toBeNull();
  expect(game.record.character).toEqual({ name: "Ayla", hp: 10, items: ["healing potion", "rope", "dagger"], dead: false });
  // The fake narrates the re-ask with the reason it was given; the first narration ("drink it down") is not saved.
  const narration = "You try, but it can't be done: Ayla chose to keep the healing potion instead of using it.";
  expect(game.moves).toEqual([
    { seq: 1, action: "I drink the potion", roll: null, narration, applied: [], refused: [], session: 1, flag: null, kept: [potion], hp: null },
  ]);
  expect(asked.map((a) => a.refused)).toEqual([undefined, [{ change: potion, reason: "Ayla chose to keep the healing potion instead of using it" }]]);
  expect(await latest(app)).toEqual(game);
});

test('when the game master fails on "Keep it", the player sees its message, nothing is saved and the question is closed', async () => {
  const message = "The game master is signed out. Sign in and send your action again.";
  const failsOnReask: GmProvider = {
    reply: (input) => (input.refused ? Promise.reject(new Error(message, { cause: "exit code 1" })) : fakeProvider.reply(input)),
  };
  const app = createApp(db, failsOnReask);
  const before = await startGame(app);
  await post(app, `/api/games/${before.id}/moves`, { action: "I drink the potion" });
  const res = await answer(app, before.id, "keep");
  expect(res.status).toBe(502);
  expect((await res.json()).error).toBe(message);
  expect(await latest(app)).toEqual(before);
});

test('"Drink it anyway" saves the move once as proposed: the potion is used up and hit points stay at 10', async () => {
  const app = createApp(db, fakeProvider);
  const { id } = await startGame(app);
  await post(app, `/api/games/${id}/moves`, { action: "I drink the potion" });
  const game: GameState = await (await answer(app, id, "use")).json();
  expect(game.question).toBeNull();
  expect(game.record.character).toEqual({ name: "Ayla", hp: 10, items: ["rope", "dagger"], dead: false });
  expect(game.moves).toEqual([
    {
      seq: 1,
      action: "I drink the potion",
      roll: null,
      narration: expect.stringContaining("potion"),
      applied: [potion],
      refused: [],
      session: 1,
      flag: null,
      kept: [],
      hp: { change: 0, now: 10 },
    },
  ]);
});

test("at 8 / 10 the question says the potion would heal only 2; drunk anyway, the move shows +2 (now 10)", async () => {
  const app = createApp(db, fakeProvider, fixed(0.1)); // a roll of 3: the climb fails for -2
  const { id } = await startGame(app);
  const fell: GameState = await (await post(app, `/api/games/${id}/moves`, { action: "I climb the wall" })).json();
  expect(fell.moves[0]!.hp).toEqual({ change: -2, now: 8 });
  const asked: GameState = await (await post(app, `/api/games/${id}/moves`, { action: "I drink the potion" })).json();
  expect(asked.question!.shortfalls).toEqual([{ change: potion, effect: 2 }]);
  const drunk: GameState = await (await answer(app, id, "use")).json();
  expect(drunk.moves[1]!.hp).toEqual({ change: 2, now: 10 });
});

test("a killing blow at 2 hit points shows the real change: -2, now 0", async () => {
  const app = createApp(db, fakeProvider, fixed(0.1, 0.1, 0.1, 0.1)); // four failed climbs, -2 each
  const { id } = await startGame(app);
  for (let i = 0; i < 4; i++) await post(app, `/api/games/${id}/moves`, { action: "I climb the wall" });
  const game: GameState = await (await post(app, `/api/games/${id}/moves`, { action: "I fight the goblin" })).json();
  expect(game.moves.map((m) => m.hp)).toEqual([8, 6, 4, 2, 0].map((now) => ({ change: -2, now })));
  expect(game.record.character).toMatchObject({ hp: 0, dead: true });
});

test("an answer with no question open is 409 and saves nothing; a bad answer is 400; an unknown game is 404", async () => {
  const app = createApp(db, fakeProvider);
  const { id } = await startGame(app);
  expect((await answer(app, 999, "use")).status).toBe(404);
  await post(app, `/api/games/${id}/moves`, { action: "I drink the potion" });
  expect((await answer(app, id, "maybe")).status).toBe(400);
  expect((await answer(app, id, "keep")).status).toBe(200);
  const again = await answer(app, id, "keep"); // already answered: a second click saves nothing more
  expect(again.status).toBe(409);
  expect((await again.json()).error).toBe("That question is no longer open. Send your action again.");
  expect(loadGame(db, id)!.moves).toHaveLength(1);
});

test("an open question stays open through a flag or a New session, and is answered into the new session", async () => {
  const app = createApp(db, fakeProvider);
  const { id } = await startGame(app);
  await post(app, `/api/games/${id}/moves`, { action: "I look around" });
  await post(app, `/api/games/${id}/moves`, { action: "I drink the potion" });
  const flagged: GameState = await (await post(app, `/api/games/${id}/moves/1/flag`, {})).json();
  expect(flagged.question!.action).toBe("I drink the potion");
  const renewed: GameState = await (await post(app, `/api/games/${id}/sessions`, {})).json();
  expect(renewed.question!.action).toBe("I drink the potion");
  const game: GameState = await (await answer(app, id, "keep")).json();
  expect(game.moves.map((m) => m.session)).toEqual([1, 2]);
});

test("a new action replaces an open question", async () => {
  const app = createApp(db, fakeProvider);
  const { id } = await startGame(app);
  await post(app, `/api/games/${id}/moves`, { action: "I drink the potion" });
  const game: GameState = await (await post(app, `/api/games/${id}/moves`, { action: "I look around" })).json();
  expect(game.question).toBeNull();
  expect(game.moves.map((m) => m.action)).toEqual(["I look around"]);
  expect((await answer(app, id, "use")).status).toBe(409);
});

test("drinking the potion again once it is gone is refused and heals nothing", async () => {
  const app = createApp(db, fakeProvider);
  const { id } = await startGame(app);
  await post(app, `/api/games/${id}/moves`, { action: "I drink the potion" });
  const drunk: GameView = await (await answer(app, id, "use")).json();
  const again: GameView = await (await post(app, `/api/games/${id}/moves`, { action: "I drink the potion" })).json();
  expect(again.record).toEqual(drunk.record);
  expect(again.moves[1]!.applied).toEqual([]);
  expect(again.moves[1]!.refused).toHaveLength(1);
  expect(again.moves[1]!.narration).not.toContain("drink it down");
});

test("using a lantern the character doesn't have is refused, saved as refused, and leaves the record unchanged", async () => {
  const app = createApp(db, fakeProvider);
  const before = await startGame(app);
  const game: GameView = await (await post(app, `/api/games/${before.id}/moves`, { action: "I light the lantern" })).json();
  expect(game.record).toEqual(before.record);
  expect(game.moves[0]!.applied).toEqual([]);
  expect(game.moves[0]!.refused.map((r) => r.change)).toEqual([{ kind: "use_item", item: "lantern" }]);
});

test("a move to an unknown game is 404 and an empty action is 400", async () => {
  const app = createApp(db, fakeProvider);
  expect((await post(app, "/api/games/999/moves", { action: "look" })).status).toBe(404);
  const { id } = await startGame(app);
  expect((await post(app, `/api/games/${id}/moves`, { action: " " })).status).toBe(400);
});

test("when the game master fails, the player sees its message, nothing is saved and the record is unchanged", async () => {
  const message = "The game master is signed out. Sign in and send your action again.";
  const failing: GmProvider = { reply: async () => { throw new Error(message, { cause: "exit code 1" }); } };
  const app = createApp(db, failing);
  const before = await startGame(app);
  const res = await post(app, `/api/games/${before.id}/moves`, { action: "I drink the potion" });
  expect(res.status).toBe(502);
  expect((await res.json()).error).toBe(message);
  expect(await (await app.request("/api/games/latest")).json()).toEqual(before);
});

test("the game, its story and its record survive a server restart", async () => {
  const path = join(dir, "app.db");
  const app = createApp(db, fakeProvider);
  const { id } = await startGame(app);
  await post(app, `/api/games/${id}/moves`, { action: "I drink the potion" });
  await answer(app, id, "use");
  const played: GameView = await (await post(app, `/api/games/${id}/moves`, { action: "I light the lantern" })).json();
  db.close();

  db = openDb(path); // afterEach closes this handle
  const reopened = await (await createApp(db, fakeProvider).request("/api/games/latest")).json();
  expect(reopened).toEqual(played);
  expect(reopened.moves).toHaveLength(2);
  expect(reopened.record.character.hp).toBe(10);
});

test("That's wrong: the flag and its note are saved on that move, survive a restart, and leave the record alone", async () => {
  const path = join(dir, "app.db");
  const app = createApp(db, fakeProvider);
  const { id } = await startGame(app);
  await post(app, `/api/games/${id}/moves`, { action: "I fight the goblin" });
  const played: GameView = await (await post(app, `/api/games/${id}/moves`, { action: "I light the lantern" })).json();

  const res = await post(app, `/api/games/${id}/moves/1/flag`, { note: "  I never had a potion  " });
  expect(res.status).toBe(200);
  const flagged: GameView = await res.json();
  expect(flagged.moves.map((m) => m.flag)).toEqual([{ note: "I never had a potion" }, null]);
  expect(flagged.record).toEqual(played.record);
  // A second press keeps the first flag; the note is optional.
  expect((await post(app, `/api/games/${id}/moves/1/flag`, { note: "again" })).status).toBe(200);
  const both: GameView = await (await post(app, `/api/games/${id}/moves/2/flag`, {})).json();
  expect(both.moves.map((m) => m.flag)).toEqual([{ note: "I never had a potion" }, { note: "" }]);
  db.close();

  db = openDb(path); // afterEach closes this handle
  expect(await (await createApp(db, fakeProvider).request("/api/games/latest")).json()).toEqual(both);
});

test("flagging a move or game that doesn't exist is 404", async () => {
  const app = createApp(db, fakeProvider);
  const { id } = await startGame(app);
  expect((await post(app, `/api/games/${id}/moves/1/flag`, { note: "" })).status).toBe(404);
  expect((await post(app, "/api/games/999/moves/1/flag", { note: "" })).status).toBe(404);
});

test("New session: story and record are unchanged, the session number goes up, and the next move is saved in it", async () => {
  const app = createApp(db, fakeProvider);
  const { id } = await startGame(app);
  expect(await (await app.request("/api/events/count")).json()).toEqual({ session_started: 1 });
  const before: GameView = await (await post(app, `/api/games/${id}/moves`, { action: "I fight the goblin" })).json();
  expect(before.session).toBe(1);

  const res = await post(app, `/api/games/${id}/sessions`, {});
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ...before, session: 2 });
  expect(await (await app.request("/api/events/count")).json()).toEqual({ session_started: 2 });

  const next: GameView = await (await post(app, `/api/games/${id}/moves`, { action: "I look" })).json();
  expect(next.moves.map((m) => m.session)).toEqual([1, 2]);
  expect((await post(app, "/api/games/999/sessions", {})).status).toBe(404);
});

test("no game yet: latest is null", async () => {
  expect(await (await createApp(db, fakeProvider).request("/api/games/latest")).json()).toBeNull();
});

test("GM_PROVIDER defaults to the signed-in claude command and an unknown name stops startup", () => {
  expect(providerFromEnv({})).toBe(claudeSubscription);
  expect(providerFromEnv({ GM_PROVIDER: "claude-subscription" })).toBe(claudeSubscription);
  expect(providerFromEnv({ GM_PROVIDER: "fake" })).toBe(fakeProvider);
  expect(() => providerFromEnv({ GM_PROVIDER: "nope" })).toThrow();
});

// A random source giving these values in order; asked once more than that, it fails the test loudly.
function fixed(...values: number[]): Random {
  return () => {
    const next = values.shift();
    if (next === undefined) throw new Error("rolled more dice than the test fixed");
    return next;
  };
}

const latest = async (app: ReturnType<typeof createApp>): Promise<GameView> => (await app.request("/api/games/latest")).json();

test("a move that needs luck shows the engine's d20 roll, narrated and saved with the move", async () => {
  const path = join(dir, "app.db");
  const app = createApp(db, fakeProvider, fixed(0.65));
  const before = await startGame(app);
  const res = await post(app, `/api/games/${before.id}/moves`, { action: "I climb the crumbling wall" });
  expect(res.status).toBe(200);
  const game: GameView = await res.json();
  expect(game.moves).toEqual([
    { seq: 1, action: "I climb the crumbling wall", roll: 14, narration: expect.stringContaining("14"), applied: [], refused: [], session: 1, flag: null, kept: [], hp: null },
  ]);
  expect(game.record).toEqual(before.record);
  db.close();

  db = openDb(path); // afterEach closes this handle
  expect((await latest(createApp(db, fakeProvider))).moves[0]!.roll).toBe(14);
});

test("at 0 hit points the character is dead for good: further moves are refused, even after a restart", async () => {
  const path = join(dir, "app.db");
  let calls = 0;
  const counting: GmProvider = { reply: (input) => (calls++, fakeProvider.reply(input)) };
  const app = createApp(db, counting, fixed());
  const { id } = await startGame(app);
  const hps: number[] = [];
  for (let i = 0; i < 4; i++) {
    const game: GameView = await (await post(app, `/api/games/${id}/moves`, { action: "I fight the goblin" })).json();
    hps.push(game.record.character.hp);
  }
  expect(hps).toEqual([7, 4, 1, 0]);
  const dead = await latest(app);
  expect(dead.record.character.dead).toBe(true);

  calls = 0;
  const refused = await post(app, `/api/games/${id}/moves`, { action: "I drink the potion" });
  expect(refused.status).toBe(409);
  expect((await refused.json()).error).toEqual(expect.any(String));
  expect(calls).toBe(0);
  expect(await latest(app)).toEqual(dead);
  db.close();

  db = openDb(path); // afterEach closes this handle
  const restarted = createApp(db, counting, fixed());
  expect(await latest(restarted)).toEqual(dead);
  expect((await post(restarted, `/api/games/${id}/moves`, { action: "I drink the potion" })).status).toBe(409);
  expect(calls).toBe(0);
  expect(await latest(restarted)).toEqual(dead);
});

test("after a death, a new game starts with a fresh character and the dead game stays saved", async () => {
  const app = createApp(db, fakeProvider, fixed());
  const { id } = await startGame(app);
  for (let i = 0; i < 4; i++) await post(app, `/api/games/${id}/moves`, { action: "I fight the goblin" });
  const dead = loadGame(db, id)!;
  expect(dead.record.character.dead).toBe(true);

  const fresh = await startGame(app);
  expect(fresh.id).not.toBe(id);
  expect(fresh.record.character).toMatchObject({ hp: 10, dead: false });
  expect(await latest(app)).toEqual(fresh);
  expect(loadGame(db, id)).toEqual(dead);
  expect(db.query("SELECT COUNT(*) AS n FROM games").get()).toEqual({ n: 2 });
});

test("replaying the same moves with the same rolls gives exactly the same game", async () => {
  const actions = ["I climb the wall", "I fight the goblin", "I climb the wall", "I drink the potion"];
  const play = async (database: Database) => {
    const app = createApp(database, fakeProvider, fixed(0.1, 0.65));
    const { id } = await startGame(app);
    for (const action of actions) expect((await post(app, `/api/games/${id}/moves`, { action })).status).toBe(200);
    const { id: _, ...game } = await latest(app);
    return game;
  };
  const first = await play(db);
  const other = openDb(join(dir, "other.db"));
  try {
    expect(await play(other)).toEqual(first);
  } finally {
    other.close();
  }
  expect(first.moves.map((m) => m.roll)).toEqual([3, null, 14, null]);
  expect(first.record.character.hp).toBe(10 - 2 - 3 + 3);
});

test("a move that lands (here, killing the character) while another waits on the game master: the waiting one is refused and not saved", async () => {
  let id = 0;
  const racing: GmProvider = {
    async reply() {
      const blow = { kind: "hp", delta: -10 } as const;
      const record = { character: { name: "Ayla", hp: 0, items: ["healing potion", "rope", "dagger"], dead: true } };
      saveMove(db, id, { action: "another player's move", roll: null, narration: "A blow.", applied: [blow], refused: [], record });
      return { narration: "You walk on.", changes: [] };
    },
  };
  const app = createApp(db, racing, fixed());
  id = (await startGame(app)).id;
  const res = await post(app, `/api/games/${id}/moves`, { action: "I walk" });
  expect(res.status).toBe(409);
  const game = await latest(app);
  expect(game.moves.map((m) => m.action)).toEqual(["another player's move"]);
  expect(game.record.character).toMatchObject({ hp: 0, dead: true });
});

test("a database from before rolls opens: its moves load with no roll and new moves save one", async () => {
  const path = join(dir, "old.db");
  const old = new SqliteFile(path, { create: true });
  old.exec(`CREATE TABLE games (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL);
    CREATE TABLE characters (id INTEGER PRIMARY KEY AUTOINCREMENT, game_id INTEGER NOT NULL, name TEXT NOT NULL,
      start_hp INTEGER NOT NULL, start_items TEXT NOT NULL);
    CREATE TABLE moves (id INTEGER PRIMARY KEY AUTOINCREMENT, game_id INTEGER NOT NULL, seq INTEGER NOT NULL,
      action TEXT NOT NULL, narration TEXT NOT NULL, applied TEXT NOT NULL, refused TEXT NOT NULL, at TEXT NOT NULL,
      UNIQUE (game_id, seq));
    INSERT INTO games (created_at) VALUES ('2026-01-01T00:00:00Z');
    INSERT INTO characters (game_id, name, start_hp, start_items) VALUES (1, 'Ayla', 10, '["rope"]');
    INSERT INTO moves (game_id, seq, action, narration, applied, refused, at)
      VALUES (1, 1, 'I look', 'Nothing stirs.', '[]', '[]', '2026-01-01T00:00:00Z');`);
  old.close();

  const upgraded = openDb(path);
  try {
    const app = createApp(upgraded, fakeProvider, fixed(0.65));
    expect((await latest(app)).moves[0]).toMatchObject({ roll: null, kept: [] });
    const game: GameView = await (await post(app, "/api/games/1/moves", { action: "I climb" })).json();
    expect(game.moves.map((m) => m.roll)).toEqual([null, 14]);
  } finally {
    upgraded.close();
  }
});

// Saves a move as if the engine had produced `character`, whatever the current rules would compute from `applied`.
const saveAs = (id: number, applied: ProposedChange[], character: Character) =>
  saveMove(db, id, { action: "an older move", roll: null, narration: "Something happened.", applied, refused: [], record: { character } });

test("a game loads the record stored with its latest move, not what the current rules make of its history", async () => {
  const path = join(dir, "app.db");
  const { id } = await startGame();
  // Saved under rules without the healing cap: the potion took Ayla from 10 to 13, so four hits leave her at 1.
  // Replayed under the cap she would be at 10, then -2: dead.
  saveAs(id, [{ kind: "use_item", item: "healing potion", hp: 3, consumed: true }], { name: "Ayla", hp: 13, items: ["rope", "dagger"], dead: false });
  for (const hp of [10, 7, 4, 1]) saveAs(id, [{ kind: "hp", delta: -3 }], { name: "Ayla", hp, items: ["rope", "dagger"], dead: false });
  const alive = { name: "Ayla", hp: 1, items: ["rope", "dagger"], dead: false };
  expect(loadGame(db, id)!.record.character).toEqual(alive);
  db.close();

  db = openDb(path); // afterEach closes this handle
  const app = createApp(db, fakeProvider, fixed(0.65));
  expect((await latest(app)).record.character).toEqual(alive);
  const res = await post(app, `/api/games/${id}/moves`, { action: "I climb the wall" });
  expect(res.status).toBe(200);
  expect(((await res.json()) as GameView).record.character).toEqual(alive);
});

test("a character stored dead stays dead, whatever the current rules make of their history", async () => {
  const path = join(dir, "app.db");
  const { id } = await startGame();
  saveAs(id, [], { name: "Ayla", hp: 0, items: ["healing potion", "rope", "dagger"], dead: true });
  db.close();

  db = openDb(path); // afterEach closes this handle
  let calls = 0;
  const counting: GmProvider = { reply: (input) => (calls++, fakeProvider.reply(input)) };
  const app = createApp(db, counting, fixed());
  expect((await latest(app)).record.character).toMatchObject({ hp: 0, dead: true });
  expect((await post(app, `/api/games/${id}/moves`, { action: "I drink the potion" })).status).toBe(409);
  expect(calls).toBe(0);
});

test("a database from before stored records: each move gets its record once, and from then on it is read", async () => {
  const path = join(dir, "old.db");
  const old = new SqliteFile(path, { create: true });
  old.exec(`CREATE TABLE games (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL);
    CREATE TABLE characters (id INTEGER PRIMARY KEY AUTOINCREMENT, game_id INTEGER NOT NULL, name TEXT NOT NULL,
      start_hp INTEGER NOT NULL, start_items TEXT NOT NULL);
    CREATE TABLE moves (id INTEGER PRIMARY KEY AUTOINCREMENT, game_id INTEGER NOT NULL, seq INTEGER NOT NULL,
      action TEXT NOT NULL, narration TEXT NOT NULL, applied TEXT NOT NULL, refused TEXT NOT NULL, at TEXT NOT NULL,
      roll INTEGER, UNIQUE (game_id, seq));
    INSERT INTO games (created_at) VALUES ('2026-01-01T00:00:00Z');
    INSERT INTO characters (game_id, name, start_hp, start_items) VALUES (1, 'Ayla', 10, '["rope"]');
    INSERT INTO moves (game_id, seq, action, narration, applied, refused, at)
      VALUES (1, 1, 'I fight', 'A cut.', '[{"kind":"hp","delta":-3}]', '[]', '2026-01-01T00:00:00Z'),
             (1, 2, 'I search', 'A lantern.', '[{"kind":"gain_item","item":"lantern"}]', '[]', '2026-01-01T00:00:00Z');`);
  old.close();

  const filled = [
    { character: { name: "Ayla", hp: 7, items: ["rope"], dead: false } },
    { character: { name: "Ayla", hp: 7, items: ["rope", "lantern"], dead: false } },
  ];
  let upgraded = openDb(path);
  try {
    const stored = upgraded.query("SELECT record FROM moves ORDER BY seq").all() as { record: string }[];
    expect(stored.map((m) => JSON.parse(m.record))).toEqual(filled);
    expect(loadGame(upgraded, 1)!.record).toEqual(filled[1]!);

    const edited = { character: { name: "Ayla", hp: 2, items: [], dead: false } };
    upgraded.query("UPDATE moves SET record = ? WHERE seq = 2").run(JSON.stringify(edited));
    upgraded.close();
    upgraded = openDb(path);
    expect(loadGame(upgraded, 1)!.record).toEqual(edited);
  } finally {
    upgraded.close();
  }
});

test("a database from before sessions: each game is one session holding its moves, new moves join it, and stats counts only games with moves", async () => {
  const path = join(dir, "old.db");
  const old = new SqliteFile(path, { create: true });
  old.exec(`CREATE TABLE events (id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, at TEXT NOT NULL);
    CREATE TABLE games (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL);
    CREATE TABLE characters (id INTEGER PRIMARY KEY AUTOINCREMENT, game_id INTEGER NOT NULL, name TEXT NOT NULL,
      start_hp INTEGER NOT NULL, start_items TEXT NOT NULL);
    CREATE TABLE moves (id INTEGER PRIMARY KEY AUTOINCREMENT, game_id INTEGER NOT NULL, seq INTEGER NOT NULL,
      action TEXT NOT NULL, narration TEXT NOT NULL, applied TEXT NOT NULL, refused TEXT NOT NULL, at TEXT NOT NULL,
      roll INTEGER, record TEXT, UNIQUE (game_id, seq));
    INSERT INTO events (type, at) VALUES ('opened', '2026-01-01T00:00:00Z');
    INSERT INTO games (created_at) VALUES ('2026-01-01T00:00:00Z'), ('2026-01-02T00:00:00Z'), ('2026-01-03T00:00:00Z');
    INSERT INTO characters (game_id, name, start_hp, start_items) VALUES (1, 'Ayla', 10, '["rope"]'), (2, 'Bran', 10, '["rope"]'),
      (3, 'Cara', 10, '["rope"]');
    INSERT INTO moves (game_id, seq, action, narration, applied, refused, at, record)
      VALUES (1, 1, 'I look', 'Nothing stirs.', '[]', '[]', '2026-01-01T00:00:00Z', '{"character":{"name":"Ayla","hp":10,"items":["rope"],"dead":false}}'),
             (2, 1, 'I look', 'Nothing stirs.', '[]', '[]', '2026-01-02T00:00:00Z', '{"character":{"name":"Bran","hp":10,"items":["rope"],"dead":false}}');`);
  old.close();

  let upgraded = openDb(path);
  try {
    expect(countEvents(upgraded)).toEqual({ session_started: 3 });
    expect(betStats(upgraded).sessions).toBe(2); // game 3 has no moves
    expect(loadGame(upgraded, 1)!.moves.map((m) => m.session)).toEqual([1]);
    const game: GameView = await (await post(createApp(upgraded, fakeProvider), "/api/games/1/moves", { action: "I look" })).json();
    expect(game.session).toBe(1);
    expect(game.moves.map((m) => m.session)).toEqual([1, 1]);
    expect(betStats(upgraded).sessions).toBe(2);
    upgraded.close();
    upgraded = openDb(path);
    expect(countEvents(upgraded)).toEqual({ session_started: 3 }); // the upgrade runs once
  } finally {
    upgraded.close();
  }
});
