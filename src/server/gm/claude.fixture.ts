// A stand-in for the claude command in claude.test.ts: `bun claude.fixture.ts <mode> <claude's flags...>`.
// It prints what claude would in each case, so the tests never call a real AI.
export {};

const mode = process.argv[2];
const stdin = await Bun.stdin.text();
const envelope = (result: string, isError = false) => JSON.stringify({ type: "result", subtype: "success", is_error: isError, result });
const reply = JSON.stringify({ narration: stdin, changes: [], flags: process.argv.slice(3) });

if (mode === "ok") console.log(envelope(reply));
else if (mode === "fenced") console.log(envelope("Here you go:\n```json\n" + reply + "\n```"));
else if (mode === "signed-out") {
  console.log(envelope("Not logged in · Please run /login", true));
  process.exit(1);
} else if (mode === "garbage") console.log("this is not json");
else if (mode === "silent") process.exit(1);
else if (mode === "hang") await Bun.sleep(60_000);
