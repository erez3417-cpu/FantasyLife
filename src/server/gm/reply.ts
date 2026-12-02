import type { ProposedChange } from "../engine/record";
import type { GmReply } from "./provider";

// The one check of a reply's shape. A provider's reply is untrusted; playTurn passes every one through here
// before anything uses it. The result is built fresh from the known fields, so nothing else the AI sends
// reaches the move log. Whether a well-formed change is allowed is the engine's call, not this one's.

// What the player is told when the game master's answer can't be used. The technical reason is the error's
// cause, for the server log: the player can't fix it, only send the action again.
export const UNUSABLE_REPLY = "The game master's answer couldn't be used, so nothing happened. Your action is still here: send it again.";

/** Fails the move because the game master's answer can't be used, for this technical reason. */
export function unusable(reason: string): never {
  throw new Error(UNUSABLE_REPLY, { cause: reason });
}

type Fields = Record<string, unknown>;

const isObject = (v: unknown): v is Fields => typeof v === "object" && v !== null && !Array.isArray(v);
const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function malformed(where: string): never {
  unusable(`the game master's reply is malformed: ${where}`);
}

/** The reply as a GmReply; otherwise the move fails as unusable, with a cause naming what is wrong. */
export function parseReply(raw: unknown): GmReply {
  if (!isObject(raw)) malformed("it is not an object");
  if ("roll" in raw) {
    if (typeof raw.roll !== "string" || raw.roll.trim() === "") malformed("roll does not say why luck matters");
    return { roll: raw.roll };
  }
  if (typeof raw.narration !== "string" || raw.narration.trim() === "") malformed("it has no narration");
  if (!Array.isArray(raw.changes)) malformed("changes is not a list");
  return { narration: raw.narration, changes: raw.changes.map((c, i) => parseChange(c, `changes[${i}]`)) };
}

function parseChange(raw: unknown, at: string): ProposedChange {
  if (!isObject(raw)) malformed(`${at} is not an object`);
  const item = () => (typeof raw.item === "string" ? raw.item : malformed(`${at} has no item`));
  switch (raw.kind) {
    case "hp":
      if (!isNumber(raw.delta)) malformed(`${at} has no number delta`);
      return { kind: "hp", delta: raw.delta };
    case "gain_item":
      return { kind: "gain_item", item: item() };
    case "lose_item":
      return { kind: "lose_item", item: item() };
    case "use_item": {
      const change: ProposedChange = { kind: "use_item", item: item() };
      if (raw.hp !== undefined) change.hp = isNumber(raw.hp) ? raw.hp : malformed(`${at} has hp that is not a number`);
      if (raw.consumed !== undefined)
        change.consumed = typeof raw.consumed === "boolean" ? raw.consumed : malformed(`${at} has consumed that is not true or false`);
      return change;
    }
    default:
      malformed(`${at} has unknown kind ${JSON.stringify(raw.kind)}`);
  }
}
