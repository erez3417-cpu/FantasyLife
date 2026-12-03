import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { MAX_HP } from "../engine/record";
import type { GmInput, GmProvider } from "./provider";

// The claude-subscription provider: the owner's signed-in `claude` command, run once per ask in print mode
// with JSON output. Only plain flags and a file path go on the command line and the move goes in on stdin:
// on Windows `claude` is a .cmd shim, and Bun refuses shell-special characters in its arguments.
// --safe-mode keeps the owner's own claude setup (CLAUDE.md, hooks, MCP servers) out of the game;
// --tools "" means it can only answer, never run anything.

const PROMPT_PATH = fileURLToPath(new URL("./claude-prompt.md", import.meta.url));
const FLAGS = ["-p", "--output-format", "json", "--tools", "", "--no-session-persistence", "--safe-mode", "--system-prompt-file", PROMPT_PATH];
const OR_FAKE = "or set GM_PROVIDER=fake to play with canned replies.";

/**
 * A provider running `command` (plus the flags above) that tells the game master the engine's maximum hit points.
 * Tests pass a stand-in command, a short timeout, and a maximum other than the engine's to show none is typed in.
 */
export function claudeProvider(command: string[] = ["claude"], timeoutMs = 120_000, maxHp = MAX_HP): GmProvider {
  const rules = rulesText(maxHp);
  return {
    async reply(input) {
      let proc;
      try {
        proc = Bun.spawn([...command, ...FLAGS], {
          cwd: tmpdir(),
          stdin: new Blob([moveText(input, rules)]),
          stdout: "pipe",
          stderr: "pipe",
          timeout: timeoutMs,
        });
      } catch (e) {
        if ((e as { code?: unknown }).code === "ENOENT")
          throw new Error(`The claude command wasn't found. Install Claude Code and sign in, ${OR_FAKE}`);
        throw new Error(`The claude command couldn't be started: ${e instanceof Error ? e.message : String(e)}`);
      }
      // Output is read while the command runs, so a full pipe can't stall it, but it is awaited only after a normal exit:
      // when the timeout kills a wrapper (Windows' claude.cmd), the claude it started can keep the pipes open,
      // so then the reads are cancelled instead.
      const readers = [proc.stdout.getReader(), proc.stderr.getReader()] as const;
      const output = Promise.all([readAll(readers[0]), readAll(readers[1])]);
      const code = await proc.exited;
      if (proc.signalCode !== null) { // ended by a signal: Bun's timeout killed it
        for (const reader of readers) reader.cancel();
        throw new Error(`The claude command didn't answer within ${timeoutMs / 1000} seconds. Check that claude works in a terminal, ${OR_FAKE}`);
      }
      const [stdout, stderr] = await output;

      // The envelope print mode writes: the model's text in result, is_error when claude itself failed.
      const envelope = readJson(stdout) as { is_error?: unknown; result?: unknown } | null | undefined;
      if (typeof envelope?.result !== "string")
        throw new Error(
          `The claude command's output couldn't be read (${firstLine(stderr) || firstLine(stdout) || "it printed nothing"}). ` +
            `Run claude in a terminal to check it works, and update Claude Code if it is old; ${OR_FAKE}`,
        );
      if (envelope.is_error || code !== 0)
        throw new Error(`The claude command failed: ${envelope.result || firstLine(stderr)}. If it is signed out, run claude in a terminal and sign in; ${OR_FAKE}`);

      // The game master's reply is one JSON object; slicing to its braces tolerates a ```json fence around it.
      // Text that isn't JSON comes back undefined, which playTurn's shape check rejects.
      const text = envelope.result;
      return readJson(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
    },
  };
}

export const claudeSubscription = claudeProvider();

async function readAll(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<string> {
  const decoder = new TextDecoder();
  let text = "";
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) text += decoder.decode(chunk.value, { stream: true });
  return text + decoder.decode();
}

// Parsed JSON, or undefined when the text isn't JSON.
function readJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const firstLine = (text: string) => text.trim().split(/\r?\n/)[0] ?? "";

// The engine's limits, stated from its own values so a rule change reaches the game master. A hint only:
// the engine still enforces them, and a wasted item use it proposes anyway still asks the player first.
function rulesText(maxHp: number): string {
  return (
    "THE ENGINE'S RULES (the engine enforces these whatever you propose):\n" +
    `- Hit points range from 0 to ${maxHp}. Healing never takes them above ${maxHp}; the rest is lost. At 0 the character dies.`
  );
}

// What the game master is given for one ask, as labelled plain-text sections.
function moveText({ action, record, story, roll, refused }: GmInput, rules: string): string {
  const sections = [
    `THE RECORD (kept by code; never contradict it):\n${JSON.stringify(record, null, 2)}`,
    rules,
    `THE STORY SO FAR:\n${story.length ? story.map((m) => `> ${m.action}\n${m.narration}`).join("\n\n") : "(this is the first move)"}`,
    `THE PLAYER'S ACTION:\n${action}`,
  ];
  if (roll) sections.push(`The engine rolled a d20 for "${roll.for}": ${roll.value}. Narrate with it; do not ask for another roll.`);
  if (refused)
    sections.push(
      `THESE CHANGES FROM YOUR LAST REPLY DID NOT HAPPEN:\n${refused.map((r) => `- ${JSON.stringify(r.change)}: ${r.reason}`).join("\n")}\n` +
        "Narrate the move without them, for these reasons; propose only changes the record allows, and none of these.",
    );
  return sections.join("\n\n");
}
