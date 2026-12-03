// `bun run stats`: prints the PRD's bet signal over all games, five `name: value` lines. With no database
// file it reads an empty in-memory one, so a fresh clone prints the same lines with zeros and no data/ folder
// is created. Sessions are counted from the session_started events named in EVENT_TYPES.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { betStats, openDb } from "../src/server/db";

const path = join(process.env.DATA_DIR ?? "data", "app.db");
const db = openDb(existsSync(path) ? path : ":memory:");
for (const [name, value] of Object.entries(betStats(db))) console.log(`${name}: ${value}`);
db.close();
