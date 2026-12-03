import { rollD20, type Random } from "../engine/dice";
import { applyChanges, touchesItem, type ItemUse, type Outcome, type RefusedChange } from "../engine/record";
import { claudeSubscription } from "./claude";
import { fakeProvider } from "./fake";
import type { GmInput, GmNarration, GmProvider } from "./provider";
import { parseReply, unusable } from "./reply";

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

// One move as the game master and the engine settled it, ready to save: the engine's outcome (the changes
// applied and refused, and the record they leave) with the narration. roll is null when none was asked for.
// asked is what the game master was last given before any re-ask (the action, record, story and roll), so the
// move can be asked about again exactly as it was played.
export type Turn = { narration: string; roll: number | null; asked: GmInput } & Outcome;

// One ask whose reply must be narration: a roll request here is a bad reply, said to be `when`.
async function narrate(gm: GmProvider, asked: GmInput, when: string): Promise<GmNarration> {
  const reply = parseReply(await gm.reply(asked));
  if ("roll" in reply) unusable(`the game master asked for a roll ${when}`);
  return reply;
}

/**
 * Asks the game master once more about the move it was asked, told which changes were taken out of it and why,
 * so its story never narrates them as done. Its new changes are judged against asked.record and must be accepted
 * whole, or the move fails.
 */
async function reask(gm: GmProvider, asked: GmInput, without: RefusedChange[], when: string) {
  const retry = await narrate(gm, { ...asked, refused: without }, when);
  const outcome = applyChanges(asked.record, retry.changes);
  if (outcome.refused.length > 0)
    unusable(`the game master again proposed changes the record doesn't allow: ${outcome.refused.map((r) => r.reason).join("; ")}`);
  return { narration: retry.narration, ...outcome };
}

/**
 * One move's exchange with the game master, with its proposals judged by the engine against input.record.
 * Every reply's shape is checked before it is used. If the game master asks for a luck roll, the engine rolls
 * one d20 and asks again with the result, so it decides luck matters before it knows the number.
 * If the engine refuses any proposed change, the game master is asked once more (reask), told what was refused
 * and why. Any bad reply fails the move.
 */
export async function playTurn(gm: GmProvider, input: GmInput, random: Random): Promise<Turn> {
  let asked = input;
  let roll: number | null = null;
  const firstReply = parseReply(await gm.reply(asked));
  let reply: GmNarration;
  if ("roll" in firstReply) {
    roll = rollD20(random);
    asked = { ...input, roll: { value: roll, for: firstReply.roll } };
    reply = await narrate(gm, asked, "a second time");
  } else reply = firstReply;

  const first = applyChanges(input.record, reply.changes);
  if (first.refused.length === 0) return { narration: reply.narration, roll, asked, ...first };
  const second = await reask(gm, asked, first.refused, "after its changes were refused");
  return { ...second, roll, asked, refused: first.refused };
}

/**
 * The move the player chose to play without wasting its items: the game master is asked once more (reask),
 * told the player kept each item the turn would have wasted, and the engine applies its new reply. If that reply
 * uses or loses a kept item in any way, the move fails: the player has said no.
 * kept is the item uses the player declined; the turn's earlier refusals stay its refusals.
 */
export async function keepItems(gm: GmProvider, turn: Turn): Promise<Turn & { kept: ItemUse[] }> {
  const kept = turn.shortfalls.map((s) => s.change);
  const { name } = turn.asked.record.character;
  const declined = kept.map((change) => ({ change, reason: `${name} chose to keep the ${change.item} instead of using it` }));
  const second = await reask(gm, turn.asked, [...turn.refused, ...declined], "after the player kept an item");
  const broken = second.applied.find((c) => kept.some((k) => touchesItem(c, k.item)));
  if (broken) unusable(`the game master used or lost an item the player chose to keep: ${JSON.stringify(broken)}`);
  return { ...second, roll: turn.roll, asked: turn.asked, refused: turn.refused, kept };
}
