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
export type ItemUse = Extract<ProposedChange, { kind: "use_item" }>;
// An applied change that used up an item for less than its full effect on hit points, e.g. a healing potion
// drunk at 10 / 10. change is the very object in Outcome.applied; effect is the hit points it actually added.
export type Shortfall = { change: ItemUse; effect: number };
export type Outcome = { record: WorldRecord; applied: ProposedChange[]; refused: RefusedChange[]; shortfalls: Shortfall[] };
// What a move did to hit points, read from the records before and after it: the change and the new total.
export type HitPointChange = { change: number; now: number };

export function startingRecord(name: string): WorldRecord {
  return { character: { name, hp: STARTING_HP, items: [...STARTING_ITEMS], dead: false } };
}

const sameItem = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Whether the change uses or loses `item`, in any way. Only such changes can take an item out of the items. */
export const touchesItem = (change: ProposedChange, item: string) =>
  (change.kind === "use_item" || change.kind === "lose_item") && sameItem(change.item, item);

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
  const shortfalls: Shortfall[] = [];
  for (const change of proposed) {
    const result = applyOne(character, change);
    if (typeof result === "string") refused.push({ change, reason: result });
    else {
      const effect = result.hp - character.hp;
      if (change.kind === "use_item" && change.consumed && change.hp !== undefined && change.hp > 0 && effect < change.hp)
        shortfalls.push({ change, effect });
      character = result;
      applied.push(change);
    }
  }
  return { record: { character }, applied, refused, shortfalls };
}

const touchesHp = (change: ProposedChange) => change.kind === "hp" || (change.kind === "use_item" && change.hp !== undefined);

/**
 * What a move did to hit points: the difference between the record before it and the record it left,
 * or null when none of its applied changes touches hit points. A difference of stored records, not a rule.
 */
export function hitPointChange(before: WorldRecord, after: WorldRecord, applied: ProposedChange[]): HitPointChange | null {
  if (!applied.some(touchesHp)) return null;
  return { change: after.character.hp - before.character.hp, now: after.character.hp };
}

/**
 * The starting record with each move's applied changes folded in, in order, under the current rules.
 * A replay, for checking determinism: the running app never loads a game through it, since each move stores its record.
 */
export function recordFrom(start: WorldRecord, appliedPerMove: ProposedChange[][]): WorldRecord {
  return appliedPerMove.reduce((record, applied) => applyChanges(record, applied).record, start);
}
