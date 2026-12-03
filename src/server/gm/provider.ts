import type { ProposedChange, RefusedChange, WorldRecord } from "../engine/record";

// What the game master is given each move: the player's action, the record and the recent story.
// roll is present only on an ask after a roll request: the engine's roll, and what the game master asked it for.
// refused is present only on a re-ask: these changes from the last reply did not happen, with reasons (the engine
// refused them, or the player chose to keep the item they would have wasted). The game master narrates the move
// without them and proposes only changes the record allows.
export type GmInput = {
  action: string;
  record: WorldRecord;
  story: { action: string; narration: string }[];
  roll?: { value: number; for: string };
  refused?: RefusedChange[];
};

// The fixed structured format of every reply: either narration plus proposed changes for the engine,
// or a request for a luck roll, saying why luck matters.
export type GmNarration = { narration: string; changes: ProposedChange[] };
// Deliberately has no field for a value: the engine rolls, so the only roll ever used is its own.
export type GmRollRequest = { roll: string };
export type GmReply = GmNarration | GmRollRequest;

// One interface, interchangeable implementations chosen by GM_PROVIDER. A provider never writes the record.
// Its reply is untrusted: playTurn checks its shape (parseReply) before anything uses it.
export interface GmProvider {
  reply(input: GmInput): Promise<unknown>;
}
