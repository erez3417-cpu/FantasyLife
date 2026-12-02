import { afterEach, beforeEach, expect, test } from "bun:test";
import { Database as SqliteFile } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Database } from "bun:sqlite";
import { createApp } from "./app";
import { loadGame, openDb, recordEvent, saveMove, type GameView } from "./db";
import type { Random } from "./engine/dice";
import type { ProposedChange } from "./engine/record";
import { providerFromEnv, type GmProvider } from "./gm";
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

test("events are counted by type, with zeros for types not seen", async () => {
  expect(await (await createApp(db, fakeProvider).request("/api/events/count")).json()).toEqual({ opened: 0 });
  recordEvent(db, "opened");
  recordEvent(db, "opened");
  expect(await (await createApp(db, fakeProvider).request("/api/events/count")).json()).toEqual({ opened: 2 });
});

test("stats prints the same format with no database at all", () => {
  const empty = mkdtempSync(join(tmpdir(), "stats-test-"));
  try {
    const p = Bun.spawnSync(["bun", "scripts/stats.ts"], { env: { ...process.env, DATA_DIR: empty }, stdout: "pipe" });
    expect(p.stdout.toString().trim()).toBe("opened 0");
  } finally {
    rmSync(empty, { recursive: true, force: true });
  }
});

const post = (app: ReturnType<typeof createApp>, path: string, body: unknown) =>
  app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

async function startGame(app = createApp(db, fakeProvider)): Promise<GameView> {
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

test("drinking the potion: the narration is saved and the engine applies +3 hit points and removes the potion", async () => {
  const app = createApp(db, fakeProvider);
  const { id } = await startGame(app);
  const res = await post(app, `/api/games/${id}/moves`, { action: "I drink the potion" });
  expect(res.status).toBe(200);
  const game: GameView = await res.json();
  expect(game.record.character).toEqual({ name: "Ayla", hp: 10, items: ["rope", "dagger"], dead: false });
  expect(game.moves).toEqual([
    {
      seq: 1,
      action: "I drink the potion",
      roll: null,
      narration: expect.stringContaining("potion"),
      applied: [{ kind: "use_item", item: "healing potion", hp: 3, consumed: true }],
      refused: [],
    },
  ]);
});

test("drinking the potion again once it is gone is refused and heals nothing", async () => {
  const app = createApp(db, fakeProvider);
  const { id } = await startGame(app);
  const drunk: GameView = await (await post(app, `/api/games/${id}/moves`, { action: "I drink the potion" })).json();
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

test("when the game master fails, nothing is saved and the record is unchanged", async () => {
  const failing: GmProvider = { reply: async () => { throw new Error("signed out"); } };
  const app = createApp(db, failing);
  const before = await startGame(app);
  const res = await post(app, `/api/games/${before.id}/moves`, { action: "I drink the potion" });
  expect(res.status).toBe(502);
  expect((await res.json()).error).toEqual(expect.any(String));
  expect(await (await app.request("/api/games/latest")).json()).toEqual(before);
});

// A provider that gives the replies in order, whatever it is asked.
const scripted = (...replies: unknown[]): GmProvider => ({ reply: async () => replies.shift() });
const potion: ProposedChange = { kind: "use_item", item: "healing potion", hp: 3, consumed: true };
const drinkReply = { narration: "You drink the potion.", changes: [potion] };

test("a refused change is never narrated as done: the game master is asked again and its refusal is the saved story", async () => {
  const app = createApp(db, scripted(drinkReply, drinkReply, { narration: "You reach for a potion, but you have none.", changes: [] }));
  const { id } = await startGame(app);
  const drunk: GameView = await (await post(app, `/api/games/${id}/moves`, { action: "I drink the potion" })).json();
  const res = await post(app, `/api/games/${id}/moves`, { action: "I drink the potion" });
  expect(res.status).toBe(200);
  const again: GameView = await res.json();
  expect(again.record).toEqual(drunk.record);
  expect(again.moves[1]).toMatchObject({ narration: "You reach for a potion, but you have none.", applied: [] });
  expect(again.moves[1]!.refused).toEqual([{ change: potion, reason: "Ayla doesn't have healing potion" }]);
});

test("a malformed reply, or a re-ask that is refused again, saves nothing and leaves the record unchanged", async () => {
  const malformed = { narration: "You feel better.", changes: [{ kind: "hp", delta: "3" }] };
  const lantern = { narration: "You light the lantern.", changes: [{ kind: "use_item", item: "lantern" }] };
  for (const gm of [scripted(malformed), scripted(lantern, lantern)]) {
    const app = createApp(db, gm);
    const before = await startGame(app);
    const res = await post(app, `/api/games/${before.id}/moves`, { action: "I act" });
    expect(res.status).toBe(502);
    expect((await res.json()).error).toStartWith("The game master failed: ");
    expect(await latest(app)).toEqual(before);
  }
});

test("the game, its story and its record survive a server restart", async () => {
  const path = join(dir, "app.db");
  const app = createApp(db, fakeProvider);
  const { id } = await startGame(app);
  await post(app, `/api/games/${id}/moves`, { action: "I drink the potion" });
  const played: GameView = await (await post(app, `/api/games/${id}/moves`, { action: "I light the lantern" })).json();
  db.close();

  db = openDb(path); // afterEach closes this handle
  const reopened = await (await createApp(db, fakeProvider).request("/api/games/latest")).json();
  expect(reopened).toEqual(played);
  expect(reopened.moves).toHaveLength(2);
  expect(reopened.record.character.hp).toBe(10);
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
    { seq: 1, action: "I climb the crumbling wall", roll: 14, narration: expect.stringContaining("14"), applied: [], refused: [] },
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
      saveMove(db, id, { action: "another player's move", roll: null, narration: "A blow.", applied: [{ kind: "hp", delta: -10 }], refused: [] });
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
    expect((await latest(app)).moves[0]!.roll).toBeNull();
    const game: GameView = await (await post(app, "/api/games/1/moves", { action: "I climb" })).json();
    expect(game.moves.map((m) => m.roll)).toEqual([null, 14]);
  } finally {
    upgraded.close();
  }
});
