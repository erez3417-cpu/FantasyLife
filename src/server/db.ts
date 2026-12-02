import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { applyChanges, startingRecord, type Outcome, type ProposedChange, type RefusedChange, type WorldRecord } from "./engine/record";

// Every event the app records, named once. The server writes them and `bun run stats` reads them,
// so both import this list instead of typing the strings. Add your product's events here.
export const EVENT_TYPES = ["opened"] as const;
export type EventType = (typeof EVENT_TYPES)[number];

// One SQLite file holds the app's data. Tables are created here, and schema changes
// are additive: add a table or a column, never drop or rename one.
export function openDb(path: string): Database {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path, { create: true });
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec(`CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL,
    at TEXT NOT NULL
  );`);
  // A game's record is stored with each move: the record that move left (see saveMove). A game's record is its
  // latest move's stored record, or its character's starting state when it has no moves. Loading never runs rules.
  db.exec(`CREATE TABLE IF NOT EXISTS games (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL
  );`);
  db.exec(`CREATE TABLE IF NOT EXISTS characters (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    game_id INTEGER NOT NULL REFERENCES games(id),
    name TEXT NOT NULL,
    start_hp INTEGER NOT NULL,
    start_items TEXT NOT NULL -- JSON string[]
  );`);
  db.exec(`CREATE TABLE IF NOT EXISTS moves (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    game_id INTEGER NOT NULL REFERENCES games(id),
    seq INTEGER NOT NULL,
    action TEXT NOT NULL,
    narration TEXT NOT NULL,
    applied TEXT NOT NULL, -- JSON ProposedChange[]
    refused TEXT NOT NULL, -- JSON RefusedChange[]
    at TEXT NOT NULL,
    UNIQUE (game_id, seq)
  );`);
  // Added with dice, for new databases and older ones alike: the move's luck roll (1 to 20), NULL when none.
  const moveColumns = db.query("PRAGMA table_info(moves)").all() as { name: string }[];
  if (!moveColumns.some((col) => col.name === "roll")) db.exec("ALTER TABLE moves ADD COLUMN roll INTEGER;");
  // Added with stored records: the JSON WorldRecord the move left. Moves saved before it get theirs here, once,
  // from their applied changes under the current rules; every move saved from then on writes its own.
  // One transaction, so the column never exists with records missing.
  if (!moveColumns.some((col) => col.name === "record")) {
    db.transaction(() => {
      db.exec("ALTER TABLE moves ADD COLUMN record TEXT;");
      const games = db.query("SELECT DISTINCT game_id AS id FROM moves").all() as { id: number }[];
      for (const game of games) {
        let record = startOf(db, game.id)!;
        const moves = db.query("SELECT id, applied FROM moves WHERE game_id = ? ORDER BY seq").all(game.id) as { id: number; applied: string }[];
        for (const move of moves) {
          record = applyChanges(record, JSON.parse(move.applied)).record;
          db.query("UPDATE moves SET record = ? WHERE id = ?").run(JSON.stringify(record), move.id);
        }
      }
    })();
  }
  return db;
}

export function recordEvent(db: Database, type: EventType, at = new Date()): void {
  db.query("INSERT INTO events (type, at) VALUES (?, ?)").run(type, at.toISOString());
}

/** How many events of each type were recorded. Types with none still appear, with 0. */
export function countEvents(db: Database): Record<EventType, number> {
  const counts = Object.fromEntries(EVENT_TYPES.map((t) => [t, 0])) as Record<EventType, number>;
  const rows = db.query("SELECT type, COUNT(*) AS n FROM events GROUP BY type").all() as { type: string; n: number }[];
  for (const row of rows) {
    if ((EVENT_TYPES as readonly string[]).includes(row.type)) counts[row.type as EventType] = row.n;
  }
  return counts;
}

export type Move = {
  seq: number;
  action: string;
  roll: number | null; // the engine's d20 luck roll, when the game master asked for one
  narration: string;
  applied: ProposedChange[];
  refused: RefusedChange[];
};
export type GameView = { id: number; record: WorldRecord; moves: Move[] };

/** Starts a game with one character, as the engine's startingRecord makes it. */
export function createGame(db: Database, name: string, at = new Date()): number {
  const { character } = startingRecord(name);
  return db.transaction(() => {
    const { id } = db.query("INSERT INTO games (created_at) VALUES (?) RETURNING id").get(at.toISOString()) as { id: number };
    db.query("INSERT INTO characters (game_id, name, start_hp, start_items) VALUES (?, ?, ?, ?)").run(
      id,
      character.name,
      character.hp,
      JSON.stringify(character.items),
    );
    return id;
  })();
}

export function latestGameId(db: Database): number | null {
  const row = db.query("SELECT MAX(id) AS id FROM games").get() as { id: number | null };
  return row.id;
}

/** The game's record before any move: its character's starting state. Null when there is no such game. */
function startOf(db: Database, gameId: number): WorldRecord | null {
  const c = db.query("SELECT name, start_hp, start_items FROM characters WHERE game_id = ?").get(gameId) as
    | { name: string; start_hp: number; start_items: string }
    | null;
  return c && { character: { name: c.name, hp: c.start_hp, items: JSON.parse(c.start_items), dead: false } };
}

/** The game, its move log, and its record as stored with its latest move. Reads only: no rule runs here. */
export function loadGame(db: Database, id: number): GameView | null {
  const start = startOf(db, id);
  if (!start) return null;
  const rows = db.query("SELECT seq, action, roll, narration, applied, refused, record FROM moves WHERE game_id = ? ORDER BY seq").all(id) as {
    seq: number;
    action: string;
    roll: number | null;
    narration: string;
    applied: string;
    refused: string;
    record: string;
  }[];
  const moves = rows.map(({ record: _, ...r }) => ({ ...r, applied: JSON.parse(r.applied), refused: JSON.parse(r.refused) }));
  const last = rows.at(-1);
  return { id, record: last ? JSON.parse(last.record) : start, moves };
}

/** Saves a move with the engine's outcome for it: what was applied, what was refused, and the record it left. */
export function saveMove(db: Database, gameId: number, move: Omit<Move, "seq" | "applied" | "refused"> & Outcome, at = new Date()): void {
  db.query(
    `INSERT INTO moves (game_id, seq, action, roll, narration, applied, refused, record, at)
     VALUES (?1, (SELECT COALESCE(MAX(seq), 0) + 1 FROM moves WHERE game_id = ?1), ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
  ).run(
    gameId,
    move.action,
    move.roll,
    move.narration,
    JSON.stringify(move.applied),
    JSON.stringify(move.refused),
    JSON.stringify(move.record),
    at.toISOString(),
  );
}
