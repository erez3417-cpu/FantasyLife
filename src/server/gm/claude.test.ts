import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { MAX_HP, startingRecord } from "../engine/record";
import { claudeProvider } from "./claude";
import type { GmInput } from "./provider";

// The provider runs a stand-in script instead of claude, the same way, on every OS CI runs: no test calls a real AI.
const fixture = fileURLToPath(new URL("./claude.fixture.ts", import.meta.url));
const standIn = (mode: string, timeoutMs?: number, maxHp?: number) => claudeProvider(["bun", fixture, mode], timeoutMs, maxHp);

const input: GmInput = {
  action: "I drink the potion",
  record: startingRecord("Ayla"),
  story: [{ action: "I look around", narration: "A dusty hall." }],
  roll: { value: 14, for: "a shaky hand" },
  refused: [{ change: { kind: "lose_item", item: "lantern" }, reason: "Ayla doesn't have lantern" }],
};

test("the move and the engine's rules go in on stdin, claude runs with no tools, and the game master's JSON reply comes back from print mode's envelope", async () => {
  const reply = (await standIn("ok").reply(input)) as { narration: string; changes: unknown[]; flags: string[] };
  expect(reply.changes).toEqual([]);
  // By default the stated maximum is the engine's own MAX_HP; the next test shows it isn't typed into the rules.
  for (const part of ["I drink the potion", "healing potion", "A dusty hall.", `"a shaky hand": 14`, "Ayla doesn't have lantern", "THE ENGINE'S RULES", `from 0 to ${MAX_HP}`])
    expect(reply.narration).toContain(part);
  expect(reply.flags).toEqual(expect.arrayContaining(["-p", "--output-format", "json", "--safe-mode", "--system-prompt-file", "--tools"]));
  expect(reply.flags[reply.flags.indexOf("--tools") + 1]).toBe("");
});

test("the stated maximum hit points is the one the provider is given, never a number typed into the rules", async () => {
  const reply = (await standIn("ok", undefined, 7).reply(input)) as { narration: string };
  expect(reply.narration).toContain("Hit points range from 0 to 7. Healing never takes them above 7;");
});

test("a reply wrapped in a ```json fence is still read", async () => {
  expect(await standIn("fenced").reply(input)).toMatchObject({ changes: [] });
});

test("signed out: the error says so and how to fix it", async () => {
  const error = standIn("signed-out").reply(input);
  await expect(error).rejects.toThrow("Not logged in");
  await expect(error).rejects.toThrow("GM_PROVIDER=fake");
});

test("output that isn't claude's JSON is an error that says what to do", async () => {
  const error = standIn("garbage").reply(input);
  await expect(error).rejects.toThrow("couldn't be read (this is not json)");
  await expect(error).rejects.toThrow("Run claude in a terminal to check it works, and update Claude Code if it is old; or set GM_PROVIDER=fake");
  await expect(standIn("silent").reply(input)).rejects.toThrow("couldn't be read (it printed nothing). Run claude in a terminal");
});

test("a claude command that doesn't answer in time is stopped and is an error, even behind a wrapper script", async () => {
  // Like claude.cmd on Windows: the wrapper is what gets killed, while the stand-in it started keeps the pipes open.
  const dir = mkdtempSync(join(tmpdir(), "claude-wrapper-"));
  try {
    const windows = process.platform === "win32";
    const wrapper = join(dir, windows ? "claude.cmd" : "claude");
    writeFileSync(wrapper, windows ? `@bun "${fixture}" %*\r\n` : `#!/bin/sh\nbun "${fixture}" "$@"\n`, { mode: 0o755 });
    const started = performance.now();
    await expect(claudeProvider([wrapper, "hang"], 300).reply(input)).rejects.toThrow("didn't answer within 0.3 seconds");
    expect(performance.now() - started).toBeLessThan(10_000);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("no claude command: the setup message says to install it or use the fake game master", async () => {
  const error = claudeProvider(["fantasylife-no-such-command"]).reply(input);
  await expect(error).rejects.toThrow("The claude command wasn't found. Install Claude Code and sign in");
  await expect(error).rejects.toThrow("GM_PROVIDER=fake");
});
