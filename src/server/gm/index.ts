import { rollD20, type Random } from "../engine/dice";
import { fakeProvider } from "./fake";
import type { GmInput, GmNarration, GmProvider } from "./provider";

export type { GmInput, GmNarration, GmProvider, GmReply, GmRollRequest } from "./provider";

// Every provider, by its GM_PROVIDER name. A new provider is one more entry.
const PROVIDERS: Record<string, GmProvider> = { fake: fakeProvider };

/** The provider GM_PROVIDER names (default fake). An unknown name stops startup with this message. */
export function providerFromEnv(env: Record<string, string | undefined> = process.env): GmProvider {
  const name = env.GM_PROVIDER ?? "fake";
  const provider = PROVIDERS[name];
  if (!provider) throw new Error(`Unknown GM_PROVIDER "${name}"; known: ${Object.keys(PROVIDERS).join(", ")}`);
  return provider;
}

/**
 * One move's exchange with the game master: ask; if it asks for a luck roll, the engine rolls one d20
 * and asks again with the result, so the game master decides luck matters before it knows the number.
 * roll is null when no roll was asked for. A second roll request in the same move is a bad reply.
 */
export async function playTurn(gm: GmProvider, input: GmInput, random: Random): Promise<GmNarration & { roll: number | null }> {
  const first = await gm.reply(input);
  if (!("roll" in first)) return { narration: first.narration, changes: first.changes, roll: null };
  const value = rollD20(random);
  const second = await gm.reply({ ...input, roll: { value, for: first.roll } });
  if ("roll" in second) throw new Error("the game master asked for a second roll");
  return { narration: second.narration, changes: second.changes, roll: value };
}
