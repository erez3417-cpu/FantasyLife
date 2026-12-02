import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { startingRecord } from "../engine/record";
import { claudeProvider } from "./claude";
import type { GmInput } from "./provider";

// The provider runs a stand-in script instead of claude, the same way, on every OS CI runs: no test calls a real AI.
const fixture = fileURLToPath(new URL("./claude.fixture.ts", import.meta.url));
const standIn = (mode: string, timeoutMs?: number) => claudeProvider(["bun", fixture, mode], timeoutMs);

const input: GmInput = {
  action: "I drink the potion",
  record: startingRecord("Ayla"),
  story: [{ action: "I look around", narration: "A dusty hall." }],
  roll: { value: 14, for: "a shaky hand" },
  refused: [{ change: { kind: "lose_item", item: "lantern" }, reason: "Ayla doesn't have lantern" }],
};

test("the move goes in on stdin and the game master's JSON reply comes back from print mode's envelope", async () => {
  const reply = (await standIn("ok").reply(input)) as { narration: string; changes: unknown[]; flags: string[] };
  expect(reply.changes).toEqual([]);
  for (const part of ["I drink the potion", "healing potion", "A dusty hall.", `"a shaky hand": 14`, "Ayla doesn't have lantern"])
    expect(reply.narration).toContain(part);
  expect(reply.flags).toEqual(expect.arrayContaining(["-p", "--output-format", "json", "--safe-mode", "--system-prompt-file"]));
});

test("a reply wrapped in a ```json fence is still read", async () => {
  expect(await standIn("fenced").reply(input)).toMatchObject({ changes: [] });
});

test("signed out: the error says so and how to fix it", async () => {
  const error = standIn("signed-out").reply(input);
  await expect(error).rejects.toThrow("Not logged in");
  await expect(error).rejects.toThrow("GM_PROVIDER=fake");
});

test("output that isn't claude's JSON is an error", async () => {
  await expect(standIn("garbage").reply(input)).rejects.toThrow("couldn't be read: this is not json");
});

test("a claude command that doesn't answer in time is stopped and is an error", async () => {
  const started = performance.now();
  await expect(standIn("hang", 300).reply(input)).rejects.toThrow("didn't answer within 0.3 seconds");
  expect(performance.now() - started).toBeLessThan(10_000);
});

test("no claude command: the setup message says to install it or use the fake game master", async () => {
  const error = claudeProvider(["fantasylife-no-such-command"]).reply(input);
  await expect(error).rejects.toThrow("The claude command wasn't found. Install Claude Code and sign in");
  await expect(error).rejects.toThrow("GM_PROVIDER=fake");
});
