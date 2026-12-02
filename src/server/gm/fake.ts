import type { GmProvider } from "./provider";

// Predictable canned replies, picked by keywords in the action. Every test uses it.
// It does not look at the record on purpose: its proposals are blind, so the engine can be seen refusing them.
export const fakeProvider: GmProvider = {
  async reply({ action }) {
    const a = action.toLowerCase();
    if (a.includes("potion"))
      return {
        narration: "You uncork the healing potion and drink it down. Warmth spreads through you.",
        changes: [
          { kind: "hp", delta: 3 },
          { kind: "lose_item", item: "healing potion" },
        ],
      };
    if (a.includes("lantern"))
      return { narration: "You reach for your lantern to light the way.", changes: [{ kind: "use_item", item: "lantern" }] };
    if (a.includes("rope"))
      return { narration: "You uncoil your rope and tie it fast.", changes: [{ kind: "use_item", item: "rope" }] };
    return { narration: `You ${action.trim()}. Nothing stirs.`, changes: [] };
  },
};
