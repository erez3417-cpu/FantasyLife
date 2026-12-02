// The world record and the rules that change it. Plain TypeScript: no database, no HTTP, no AI.
// The game master only proposes changes; applyChanges decides which ones happen.

const STARTING_HP = 10;
// A character's maximum is their starting hit points; it does not change in this release.
export const MAX_HP = STARTING_HP;
// The PRD's example kit. In this slice the player only picks a name.
const STARTING_ITEMS = ["healing potion", "rope", "dagger"] as const;

// dead is set by the engine when hit points reach 0, and nothing ever clears it.
export type Character = { name: string; hp: number; items: string[]; dead: boolean };
export type WorldRecord = { character: Character };

export type ProposedChange =
  | { kind: "hp"; delta: number } // + heals (never above MAX_HP), - harms
  | { kind: "gain_item"; item: string }
  | { kind: "lose_item"; item: string } // removed from the items
  // Must be held. What using it does travels with it, so the effect is refused with the item:
  // drinking a potion the character no longer holds heals nothing. hp: the effect on hit points;
  // consumed: the item is gone afterwards. Neither: the record is unchanged (e.g. "light the lantern").
  | { kind: "use_item"; item: string; hp?: number; consumed?: boolean };

export type RefusedChange = { change: ProposedChange; reason: string };
export type Outcome = { record: WorldRecord; applied: ProposedChange[]; refused: RefusedChange[] };

export function startingRecord(name: string): WorldRecord {
  return { character: { name, hp: STARTING_HP, items: [...STARTING_ITEMS], dead: false } };
}

const sameItem = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

// One change against one character: the changed character, or the reason it is refused.
// Every change to a dead character is refused, so death is final.
function applyOne(c: Character, change: ProposedChange): Character | string {
  if (c.dead) return `${c.name} is dead`;
  switch (change.kind) {
    case "hp":
      return changeHp(c, change.delta);
    case "gain_item": {
      const item = change.item.trim();
      if (item === "") return "an item needs a name";
      return { ...c, items: [...c.items, item] };
    }
    case "lose_item": {
      const at = held(c, change.item);
      if (at === -1) return missing(c, change.item);
      return without(c, at);
    }
    case "use_item": {
      const at = held(c, change.item);
      if (at === -1) return missing(c, change.item);
      const used = change.hp === undefined ? c : changeHp(c, change.hp);
      if (typeof used === "string") return used;
      return change.consumed ? without(used, at) : used;
    }
  }
}

const held = (c: Character, item: string) => c.items.findIndex((h) => sameItem(h, item));
const missing = (c: Character, item: string) => `${c.name} doesn't have ${item}`;
const without = (c: Character, at: number): Character => ({ ...c, items: c.items.filter((_, i) => i !== at) });

function changeHp(c: Character, delta: number): Character | string {
  if (!Number.isInteger(delta) || delta === 0) return `hit point change ${delta} is not a whole non-zero number`;
  const hp = Math.min(MAX_HP, Math.max(0, c.hp + delta));
  return { ...c, hp, dead: hp === 0 };
}

/** Why the character can take no move, or null when they can. The one owner of "a dead character takes no moves". */
export function moveRefusal(record: WorldRecord): string | null {
  const { character } = record;
  return character.dead ? `${character.name} is dead and can take no more moves.` : null;
}

/** Applies the proposed changes in order, each against the record the ones before it left. Never mutates its input. */
export function applyChanges(record: WorldRecord, proposed: ProposedChange[]): Outcome {
  let character = record.character;
  const applied: ProposedChange[] = [];
  const refused: RefusedChange[] = [];
  for (const change of proposed) {
    const result = applyOne(character, change);
    if (typeof result === "string") refused.push({ change, reason: result });
    else {
      character = result;
      applied.push(change);
    }
  }
  return { record: { character }, applied, refused };
}

/**
 * The starting record with each move's applied changes folded in, in order, under the current rules.
 * A replay, for checking determinism: the running app never loads a game through it, since each move stores its record.
 */
export function recordFrom(start: WorldRecord, appliedPerMove: ProposedChange[][]): WorldRecord {
  return appliedPerMove.reduce((record, applied) => applyChanges(record, applied).record, start);
}
