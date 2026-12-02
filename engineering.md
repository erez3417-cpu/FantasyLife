# Engineering

- **One command checks everything:** `bun run check` runs type checks and every test. Every change keeps it green.
- **Tests:** every behavior change comes with a test that fails without it. Tests are `*.test.ts` beside the code and use `bun test`.
- **Tests never call a real AI:** they use the `fake` provider. No test needs a key, the `claude` command or the network.
- **Rules are deterministic:** dice take an injectable random source; engine tests fix the rolls and assert exact outcomes. A replay of a game's moves with the same rolls gives the same record.
- **The AI never writes the record:** only the game engine changes hit points, items, death, places, people and facts. A change that reaches the record without passing the engine is a review finding.
- **Death is final:** no code path brings a dead character back or lets them move.
- **The story plan never reaches a player:** every player-facing response is tested to exclude it.
- **Runs everywhere:** commands and scripts work on Windows, macOS and Linux, and CI runs the checks on Linux and Windows. No bash-only scripts in the app, and no hard-coded paths or path separators. Tests close every file and database handle before deleting their temporary folders (Windows refuses to delete an open file).
- **Dependencies:** add one only when it removes real work. Say why in the pull request.
- **Data:** never commit the `data/` folder. Schema changes are additive: add a table or a column, never drop or rename one.
- **Failures are never silent:** a move that fails (AI down, refused, bad reply) shows the player an error and keeps what they typed, and leaves the record unchanged. Once a move is saved, the request succeeds even if a follow-up write (an event) fails; log that failure instead of reporting the move as failed, so a retry never duplicates a move.
- **UI state follows the server:** after each request, update the screen from what the server returned (or a functional state update), never from a copy taken before the request, so two quick actions can't overwrite each other.
- **Event and status names live in one list** (`EVENT_TYPES` in `src/server/db.ts`); code imports it rather than typing the strings.
- **Secrets:** read from the environment; `.env.example` lists every variable with a fake value.
- **UI:** the story and the record are both readable at 1280 px wide; every control is reachable by keyboard, and Enter submits a move.
- **Small changes:** one outcome per pull request.
