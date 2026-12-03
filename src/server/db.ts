import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  applyChanges,
  hitPointChange,
  startingRecord,
  type HitPointChange,
  type ItemUse,
  type Outcome,
  type ProposedChange,
  type RefusedChange,
  type WorldRecord,
} from "./engine/record";

// Every event the app records, named once. Code that needs an event name imports this list instead of
// typing the string. Each event belongs to a game.
// session_started: a game was created, or its player pressed "New session". A game's current session number
// is how many of these it has; each move stores the number current when it was saved.
export const EVENT_TYPES = ["session_started"] as const;
export type EventType = (typeof EVENT_TYPES)[number];
const SESSION_STARTED: EventType = "session_started";
// The game's current session number, for the game bound as ?1 and SESSION_STARTED bound as ?2.
const CURRENT_SESSION = "(SELECT COUNT(*) FROM events WHERE type = ?2 AND game_id = ?1)";

// One SQLite file holds the app's data. Tables are created here, and schema changes
// are additive: add a table or a column, never drop or rename one.
export function openDb(path: string): Database {
  // Absolute, because Bun on Windows throws EEXIST for mkdir(".") even with recursive set, as for DATA_DIR=".".
  if (path !== ":memory:") mkdirSync(resolve(dirname(path)), { recursive: true });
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
  // Added with sessions: the game an event belongs to. Events from before it keep NULL.
  const eventColumns = db.query("PRAGMA table_info(events)").all() as { name: string }[];
  if (!eventColumns.some((col) => col.name === "game_id")) db.exec("ALTER TABLE events ADD COLUMN game_id INTEGER;");
  // Added with sessions: the session the move was played in. Older databases count each existing game as one
  // session, started when the game was created and holding all its moves. One transaction, so the column never
  // exists without the session_started events it counts.
  if (!moveColumns.some((col) => col.name === "session")) {
    db.transaction(() => {
      db.exec("ALTER TABLE moves ADD COLUMN session INTEGER;");
      db.query("INSERT INTO events (type, at, game_id) SELECT ?, created_at, id FROM games").run(SESSION_STARTED);
      db.exec("UPDATE moves SET session = 1;");
    })();
  }
  // A player's "That's wrong" on one move, with an optional note ("" when none). One per move.
  db.exec(`CREATE TABLE IF NOT EXISTS flags (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    game_id INTEGER NOT NULL REFERENCES games(id),
    seq INTEGER NOT NULL,
    note TEXT NOT NULL,
    at TEXT NOT NULL,
    UNIQUE (game_id, seq)
  );`);
  // Added with the wasted-item question: JSON ItemUse[], the item uses the player chose to keep
  // instead of wasting. NULL (moves saved before it) means none.
  if (!moveColumns.some((col) => col.name === "kept")) db.exec("ALTER TABLE moves ADD COLUMN kept TEXT;");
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

export function recordEvent(db: Database, type: EventType, gameId: number, at = new Date()): void {
  db.query("INSERT INTO events (type, at, game_id) VALUES (?, ?, ?)").run(type, at.toISOString(), gameId);
}

/** Starts a new session in the game. Its story and record carry on unchanged; later moves save the new session number. */
export function startSession(db: Database, gameId: number, at = new Date()): void {
  recordEvent(db, SESSION_STARTED, gameId, at);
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
  session: number; // the session the move was played in
  flag: { note: string } | null; // the player's "That's wrong" on it, if any
  kept: ItemUse[]; // item uses the player kept when asked, so they were not applied
  hp: HitPointChange | null; // what the move did to hit points, from the records before and after it
};
// session: the game's current session number.
export type GameView = { id: number; session: number; record: WorldRecord; moves: Move[] };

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
    startSession(db, id, at);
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
  const rows = db.query(
    `SELECT m.seq, m.action, m.roll, m.narration, m.applied, m.refused, m.session, m.kept, m.record, f.note
     FROM moves m LEFT JOIN flags f ON f.game_id = m.game_id AND f.seq = m.seq
     WHERE m.game_id = ? ORDER BY m.seq`,
  ).all(id) as {
    seq: number;
    action: string;
    roll: number | null;
    narration: string;
    applied: string;
    refused: string;
    session: number;
    kept: string | null;
    record: string;
    note: string | null;
  }[];
  let record = start;
  const moves = rows.map(({ record: after, note, ...r }): Move => {
    const before = record;
    record = JSON.parse(after);
    const applied: ProposedChange[] = JSON.parse(r.applied);
    return {
      ...r,
      applied,
      refused: JSON.parse(r.refused),
      kept: JSON.parse(r.kept ?? "[]"),
      hp: hitPointChange(before, record, applied),
      flag: note === null ? null : { note },
    };
  });
  const { session } = db.query(`SELECT ${CURRENT_SESSION} AS session`).get(id, SESSION_STARTED) as { session: number };
  return { id, session, record, moves };
}

/** Saves a move with the engine's outcome for it (what was applied, what was refused, and the record it left),
 * and the item uses the player kept (none when not given), in the game's current session. */
export function saveMove(
  db: Database,
  gameId: number,
  move: Pick<Move, "action" | "roll" | "narration"> & Pick<Outcome, "record" | "applied" | "refused"> & { kept?: ItemUse[] },
  at = new Date(),
): void {
  db.query(
    `INSERT INTO moves (game_id, seq, session, action, roll, narration, applied, refused, kept, record, at)
     VALUES (?1, (SELECT COALESCE(MAX(seq), 0) + 1 FROM moves WHERE game_id = ?1), ${CURRENT_SESSION}, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
  ).run(
    gameId,
    SESSION_STARTED,
    move.action,
    move.roll,
    move.narration,
    JSON.stringify(move.applied),
    JSON.stringify(move.refused),
    JSON.stringify(move.kept ?? []),
    JSON.stringify(move.record),
    at.toISOString(),
  );
}

/** Flags move `seq` of the game as wrong, with an optional note. False when there is no such move.
 * A move flagged already keeps its first flag. */
export function flagMove(db: Database, gameId: number, seq: number, note: string, at = new Date()): boolean {
  if (!db.query("SELECT 1 FROM moves WHERE game_id = ? AND seq = ?").get(gameId, seq)) return false;
  db.query("INSERT OR IGNORE INTO flags (game_id, seq, note, at) VALUES (?, ?, ?, ?)").run(gameId, seq, note, at.toISOString());
  return true;
}

/** The bet's numbers over all games, in the order `bun run stats` prints them. A session is counted once it
 * holds a move: one per (game, session) pair among the saved moves, so an empty session or an unplayed game adds none. */
export function betStats(db: Database) {
  const { moves } = db.query("SELECT COUNT(*) AS moves FROM moves").get() as { moves: number };
  const { flagged } = db.query("SELECT COUNT(*) AS flagged FROM flags").get() as { flagged: number };
  const { sessions, longest } = db
    .query(
      "SELECT COUNT(*) AS sessions, COALESCE(MAX(n), 0) AS longest FROM (SELECT COUNT(*) AS n FROM moves GROUP BY game_id, session)",
    )
    .get() as { sessions: number; longest: number };
  return {
    sessions,
    moves,
    flagged,
    flagged_per_100_moves: moves === 0 ? "0.0" : ((flagged * 100) / moves).toFixed(1),
    longest_session_moves: longest,
  };
}
