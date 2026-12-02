import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import type { GmInput, GmProvider } from "./provider";

// The claude-subscription provider: the owner's signed-in `claude` command, run once per ask in print mode
// with JSON output. Only plain flags and a file path go on the command line and the move goes in on stdin:
// on Windows `claude` is a .cmd shim, and Bun refuses shell-special characters in its arguments.
// --safe-mode keeps the owner's own claude setup (CLAUDE.md, hooks, MCP servers) out of the game;
// --tools "" means it can only answer, never run anything.

const PROMPT_PATH = fileURLToPath(new URL("./claude-prompt.md", import.meta.url));
const FLAGS = ["-p", "--output-format", "json", "--tools", "", "--no-session-persistence", "--safe-mode", "--system-prompt-file", PROMPT_PATH];
const OR_FAKE = "or set GM_PROVIDER=fake to play with canned replies.";

/** A provider running `command` (plus the flags above). Tests pass a stand-in command and a short timeout. */
export function claudeProvider(command: string[] = ["claude"], timeoutMs = 120_000): GmProvider {
  return {
    async reply(input) {
      let proc;
      try {
        proc = Bun.spawn([...command, ...FLAGS], {
          cwd: tmpdir(),
          stdin: new Blob([moveText(input)]),
          stdout: "pipe",
          stderr: "pipe",
          timeout: timeoutMs,
        });
      } catch (e) {
        if ((e as { code?: unknown }).code === "ENOENT")
          throw new Error(`The claude command wasn't found. Install Claude Code and sign in, ${OR_FAKE}`);
        throw new Error(`The claude command couldn't be started: ${e instanceof Error ? e.message : String(e)}`);
      }
      const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
      if (proc.signalCode !== null) // ended by a signal: Bun's timeout killed it
        throw new Error(`The claude command didn't answer within ${timeoutMs / 1000} seconds. Check that claude works in a terminal, ${OR_FAKE}`);

      // The envelope print mode writes: the model's text in result, is_error when claude itself failed.
      const envelope = readJson(stdout) as { is_error?: unknown; result?: unknown } | null | undefined;
      if (typeof envelope?.result !== "string")
        throw new Error(`The claude command's output couldn't be read: ${firstLine(stderr) || firstLine(stdout)}`);
      if (envelope.is_error || code !== 0)
        throw new Error(`The claude command failed: ${envelope.result || firstLine(stderr)}. If it is signed out, run claude in a terminal and sign in; ${OR_FAKE}`);

      // The game master's reply is one JSON object; slicing to its braces tolerates a ```json fence around it.
      const text = envelope.result;
      const reply = readJson(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
      if (reply === undefined) throw new Error("the game master's reply is not JSON");
      return reply;
    },
  };
}

export const claudeSubscription = claudeProvider();

// Parsed JSON, or undefined when the text isn't JSON.
function readJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const firstLine = (text: string) => text.trim().split(/\r?\n/)[0] ?? "";

// What the game master is given for one ask, as labelled plain-text sections.
function moveText({ action, record, story, roll, refused }: GmInput): string {
  const sections = [
    `THE RECORD (kept by code; never contradict it):\n${JSON.stringify(record, null, 2)}`,
    `THE STORY SO FAR:\n${story.length ? story.map((m) => `> ${m.action}\n${m.narration}`).join("\n\n") : "(this is the first move)"}`,
    `THE PLAYER'S ACTION:\n${action}`,
  ];
  if (roll) sections.push(`The engine rolled a d20 for "${roll.for}": ${roll.value}. Narrate with it; do not ask for another roll.`);
  if (refused)
    sections.push(
      `THE ENGINE REFUSED THESE CHANGES FROM YOUR LAST REPLY:\n${refused.map((r) => `- ${JSON.stringify(r.change)}: ${r.reason}`).join("\n")}\n` +
        "Narrate the attempt failing; propose only changes the record allows.",
    );
  return sections.join("\n\n");
}
