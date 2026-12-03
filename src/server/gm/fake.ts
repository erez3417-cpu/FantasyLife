import type { GmInput, GmProvider, GmReply } from "./provider";

// Predictable canned replies, picked by keywords in the action. Every test uses it.
// It does not look at the record on purpose: its proposals are blind, so the engine can be seen refusing them.
// Asked again after a refusal (or an item the player kept), it narrates the attempt failing with the reasons
// it was given and proposes nothing.
export const fakeProvider: GmProvider = {
  async reply({ action, roll, refused }: GmInput): Promise<GmReply> {
    if (refused)
      return { narration: `You try, but it can't be done: ${refused.map((r) => r.reason).join("; ")}.`, changes: [] };
    const a = action.toLowerCase();
    if (a.includes("climb")) {
      if (!roll) return { roll: "climbing" };
      if (roll.value >= 10)
        return { narration: `With a ${roll.value} you find a handhold and haul yourself up.`, changes: [] };
      return { narration: `With a ${roll.value} the stone crumbles and you fall.`, changes: [{ kind: "hp", delta: -2 }] };
    }
    if (a.includes("goblin"))
      return { narration: "A goblin's club catches you.", changes: [{ kind: "hp", delta: -3 }] };
    if (a.includes("potion"))
      return {
        narration: "You uncork the healing potion and drink it down. Warmth spreads through you.",
        changes: [{ kind: "use_item", item: "healing potion", hp: 3, consumed: true }],
      };
    if (a.includes("lantern"))
      return { narration: "You reach for your lantern to light the way.", changes: [{ kind: "use_item", item: "lantern" }] };
    if (a.includes("rope"))
      return { narration: "You uncoil your rope and tie it fast.", changes: [{ kind: "use_item", item: "rope" }] };
    return { narration: `You try: "${action.trim()}". Nothing stirs.`, changes: [] };
  },
};
