// The world record and the rules that change it. Plain TypeScript: no database, no HTTP, no AI.
// The game master only proposes changes; applyChanges decides which ones happen.

export const STARTING_HP = 10;
// The PRD's example kit. In this slice the player only picks a name.
export const STARTING_ITEMS = ["healing potion", "rope", "dagger"] as const;

export type Character = { name: string; hp: number; items: string[] };
export type WorldRecord = { character: Character };

export type ProposedChange =
  | { kind: "hp"; delta: number } // + heals, - harms
  | { kind: "gain_item"; item: string }
  | { kind: "lose_item"; item: string } // removed from the items
  | { kind: "use_item"; item: string }; // must be held; the record is unchanged (e.g. "light the lantern")

export type RefusedChange = { change: ProposedChange; reason: string };
export type Outcome = { record: WorldRecord; applied: ProposedChange[]; refused: RefusedChange[] };

export function startingRecord(name: string): WorldRecord {
  return { character: { name, hp: STARTING_HP, items: [...STARTING_ITEMS] } };
}

const sameItem = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

// One change against one character: the changed character, or the reason it is refused.
function applyOne(c: Character, change: ProposedChange): Character | string {
  switch (change.kind) {
    case "hp":
      if (!Number.isInteger(change.delta) || change.delta === 0) return `hit point change ${change.delta} is not a whole non-zero number`;
      return { ...c, hp: Math.max(0, c.hp + change.delta) };
    case "gain_item": {
      const item = change.item.trim();
      if (item === "") return "an item needs a name";
      return { ...c, items: [...c.items, item] };
    }
    case "lose_item":
    case "use_item": {
      const at = c.items.findIndex((held) => sameItem(held, change.item));
      if (at === -1) return `${c.name} doesn't have ${change.item}`;
      return change.kind === "use_item" ? c : { ...c, items: c.items.filter((_, i) => i !== at) };
    }
  }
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

/** The current record: the starting record with each move's applied changes folded in, in order. */
export function recordFrom(start: WorldRecord, appliedPerMove: ProposedChange[][]): WorldRecord {
  return appliedPerMove.reduce((record, applied) => applyChanges(record, applied).record, start);
}
