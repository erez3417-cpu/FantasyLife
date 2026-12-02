import type { ProposedChange, WorldRecord } from "../engine/record";

// What the game master is given each move: the player's action, the record and the recent story.
export type GmInput = { action: string; record: WorldRecord; story: { action: string; narration: string }[] };

// The fixed structured format of every reply: narration plus proposed changes for the engine.
export type GmReply = { narration: string; changes: ProposedChange[] };

// One interface, interchangeable implementations chosen by GM_PROVIDER. A provider never writes the record.
export interface GmProvider {
  reply(input: GmInput): Promise<GmReply>;
}
