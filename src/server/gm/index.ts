import { rollD20, type Random } from "../engine/dice";
import { applyChanges, type ProposedChange, type RefusedChange } from "../engine/record";
import { claudeSubscription } from "./claude";
import { fakeProvider } from "./fake";
import type { GmInput, GmNarration, GmProvider, GmReply } from "./provider";
import { parseReply } from "./reply";

export type { GmInput, GmNarration, GmProvider, GmReply, GmRollRequest } from "./provider";

// Every provider, by its GM_PROVIDER name. A new provider is one more entry.
const PROVIDERS: Record<string, GmProvider> = { fake: fakeProvider, "claude-subscription": claudeSubscription };

/**
 * The provider GM_PROVIDER names (default claude-subscription, the owner's signed-in claude command).
 * An unknown name stops startup with this message. Nothing is run here, so the app starts without claude.
 */
export function providerFromEnv(env: Record<string, string | undefined> = process.env): GmProvider {
  const name = env.GM_PROVIDER ?? "claude-subscription";
  const provider = PROVIDERS[name];
  if (!provider) throw new Error(`Unknown GM_PROVIDER "${name}"; known: ${Object.keys(PROVIDERS).join(", ")}`);
  return provider;
}

// One move as the game master and the engine settled it, ready to save. roll is null when none was asked for.
export type Turn = { narration: string; roll: number | null; applied: ProposedChange[]; refused: RefusedChange[] };

/**
 * One move's exchange with the game master, with its proposals judged by the engine against input.record.
 * Every reply's shape is checked before it is used. If the game master asks for a luck roll, the engine rolls
 * one d20 and asks again with the result, so it decides luck matters before it knows the number.
 * If the engine refuses any proposed change, the game master is asked once more, told what was refused and why,
 * so the story never narrates a refused change as done. A reply is applied whole or not at all: that second
 * reply must be accepted entirely, or the move fails. Any bad reply fails the move.
 */
export async function playTurn(gm: GmProvider, input: GmInput, random: Random): Promise<Turn> {
  const ask = async (asked: GmInput): Promise<GmReply> => parseReply(await gm.reply(asked));
  const narration = async (asked: GmInput, rollRequested: string): Promise<GmNarration> => {
    const reply = await ask(asked);
    if ("roll" in reply) throw new Error(`the game master asked for a roll ${rollRequested}`);
    return reply;
  };

  let asked = input;
  let roll: number | null = null;
  const firstReply = await ask(asked);
  let reply: GmNarration;
  if ("roll" in firstReply) {
    roll = rollD20(random);
    asked = { ...input, roll: { value: roll, for: firstReply.roll } };
    reply = await narration(asked, "a second time");
  } else reply = firstReply;

  const first = applyChanges(input.record, reply.changes);
  if (first.refused.length === 0) return { narration: reply.narration, roll, applied: first.applied, refused: [] };

  const retry = await narration({ ...asked, refused: first.refused }, "after its changes were refused");
  const second = applyChanges(input.record, retry.changes);
  if (second.refused.length > 0)
    throw new Error(`the game master again proposed changes the record doesn't allow: ${second.refused.map((r) => r.reason).join("; ")}`);
  return { narration: retry.narration, roll, applied: second.applied, refused: first.refused };
}
