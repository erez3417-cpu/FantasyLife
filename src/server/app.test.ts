import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Database } from "bun:sqlite";
import { createApp } from "./app";
import { openDb, recordEvent, type GameView } from "./db";
import { providerFromEnv, type GmProvider } from "./gm";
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
  expect(game.record).toEqual({ character: { name: "Ayla", hp: 10, items: ["healing potion", "rope", "dagger"] } });
  expect(game.moves).toEqual([]);
  expect((await post(createApp(db, fakeProvider), "/api/games", { name: "  " })).status).toBe(400);
});

test("drinking the potion: the narration is saved and the engine applies +3 hit points and removes the potion", async () => {
  const app = createApp(db, fakeProvider);
  const { id } = await startGame(app);
  const res = await post(app, `/api/games/${id}/moves`, { action: "I drink the potion" });
  expect(res.status).toBe(200);
  const game: GameView = await res.json();
  expect(game.record.character).toEqual({ name: "Ayla", hp: 13, items: ["rope", "dagger"] });
  expect(game.moves).toEqual([
    {
      seq: 1,
      action: "I drink the potion",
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
  expect(reopened.record.character.hp).toBe(13);
});

test("no game yet: latest is null", async () => {
  expect(await (await createApp(db, fakeProvider).request("/api/games/latest")).json()).toBeNull();
});

test("GM_PROVIDER defaults to fake and an unknown name stops startup", () => {
  expect(providerFromEnv({})).toBe(fakeProvider);
  expect(providerFromEnv({ GM_PROVIDER: "fake" })).toBe(fakeProvider);
  expect(() => providerFromEnv({ GM_PROVIDER: "nope" })).toThrow();
});
