# Architecture

## Stack
- Bun, TypeScript (strict), React + Vite for the UI, Hono on Bun for the server, SQLite through `bun:sqlite`, `bun test`.
- Why: the bootcamp's supported stack, the same commands on Windows, macOS and Linux, and it starts from the kit's scaffold.

## How it runs
- Install: `bun install`
- Develop: `bun run dev` (Vite dev server for the UI, with the API server beside it)
- Start (production mode): `bun run start`, one Bun process serving the API and the built UI, reading the port from `PORT` (default 3000) and the data folder from `DATA_DIR` (default `data/`)
- Health: `GET /health` answers `200 ok` once the app is ready
- Test everything: `bun run check` (`tsc --noEmit`, then `bun test`). CI runs exactly this.
- The bet's command: `bun run stats`

## Shape
- Browser UI -> HTTP API -> game engine -> SQLite file. In Phase 4 the server also pushes each move to every browser in the game.
- **Game engine** (server side, plain TypeScript, no AI): owns the world record and the rules. It rolls dice, applies or refuses proposed changes, keeps hit points between 0 and the starting 10 (healing never goes above it), and marks death at 0 hit points. It also reports each applied change that uses up an item for less than its full effect (a healing potion at or near full health); the server then saves nothing and asks the player whether to use the item anyway or keep it, and on "keep" the game master is asked once more, told the player kept the item, and its new reply is applied and saved (if that reply uses or loses the kept item in any way, the move fails and nothing is saved). The question waits in the server's memory, so a restart drops it and the player sends the action again. Dice take an injectable random source, so tests and replays are exact.
- **Game master** (server side): builds what the AI is given each move from the record, the engine's limits (the maximum hit points, read from the engine's own value, as a hint so it avoids proposing a wasted item use; the engine still enforces them and the question above still catches a wasted proposal), the recent story and (from Phase 3) the story plan; asks the AI for narration plus proposed changes in a fixed structured format; checks every reply's shape before anything uses it (a malformed reply fails the move); when the AI's reply asks for a luck roll instead, has the engine roll and asks again with the result, so the AI never supplies a roll; hands the proposals to the engine. When the engine refuses a proposed change, or the player chooses to keep an item the move would have wasted, it asks the AI once more, telling it which changes did not happen and why, so the story never narrates them as done; that reply is applied whole or the move fails. It never writes to the record itself.
- **Providers**: the game master talks to one small interface with interchangeable implementations, chosen by `GM_PROVIDER`:
  - `fake`: predictable canned replies; every test uses it.
  - `claude-subscription` (default for local play): runs the owner's signed-in `claude` command as a subprocess in print mode with JSON output. Only plain flags go on its command line and the move goes in on stdin, so the same call works on Windows (where `claude` is a `.cmd` shim) and Linux.
  - `openrouter` (Phase 4, required for online play): `OPENROUTER_API_KEY` plus `OPENROUTER_MODEL`.
- Data lives in one SQLite file at `data/app.db`, created on first start, never committed.

## Files
- `src/server/app.ts`: the API; routes under `/api`, plus `/health`.
- `src/server/db.ts`: the SQLite file and its tables (schema changes are additive), and `EVENT_TYPES`, the one list of event names, which code imports rather than typing the strings.
- `src/server/main.ts`: production entry.
- `src/server/engine/`: the rules and the world record (no AI, no HTTP).
- `src/server/gm/`: the game master and its providers.
- `src/web/`: the React UI (`App.tsx` is the first screen: story on one side, record on the other).
- `scripts/stats.ts`: the bet's command, printing the five lines over all games; with no database file it reads an empty one, so it prints zeros. `scripts/dev.ts`: the dev servers.
- Tests are `*.test.ts` beside the code. Screen tests that click run in happy-dom, a browser-like page in memory (`src/web/App.dom.test.tsx`).

## Data
- A **game** has characters, a move log, and (from Phase 3) story plan versions.
- A **character** has a name, hit points, items, and alive or dead.
- A **move** is one player action, its dice rolls, the game master's narration, the changes applied and the changes refused, the item uses the player chose to keep when asked, and the record after it (hit points, items, alive or dead). What a move did to hit points is shown as the difference between the record before it and the record after it, never as the amount proposed. A game's record is its latest move's stored record; loading reads it and never re-runs rules, so a rule change affects only moves made after it.
- A **flag** is a player's "That's wrong" on one move, with an optional note.
- A **session** starts with a `session_started` event (the game was created, or "New session" was pressed); a game's current session number is how many it has, and each move stores the number it was played in. Pauses never start one.
- From Phase 2: **places**, **people** (characters the game master controls) and **facts**, each tied to the move that set or changed it; and **summaries** of older story.
- A **story plan version** holds the premise, goal, open threads, and the reason for the revision. It is never sent to a player.

## Boundaries
- Secrets come from `.env`, never committed; `.env.example` lists every variable with a fake value. The app starts and `bun run check` passes with none set.
- If the AI provider is missing, signed out or fails, the move is not saved, the player's typed action is kept, and the screen says what to fix. The record never changes on a failed AI call.
- Local play binds to `127.0.0.1`. Phase 4 decides how friends reach the game (see Decisions deferred).
- The story plan is filtered out of every player-facing response.
- Online play never uses the `claude-subscription` provider.

## Decisions deferred
- How friends reach the game in Phase 4: a tunnel or the local network. Settled before Phase 4 merges.
- How the server pushes moves to browsers in Phase 4 (polling or a live connection). Settled when Phase 4 is planned.
- The size limit for what the game master is given each move (Phase 2). Settled by measuring a 150-move test game.
