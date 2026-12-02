import { expect, test } from "bun:test";
import { parseReply, UNUSABLE_REPLY } from "./reply";

test("a well-formed reply comes back with only its known fields", () => {
  const raw = {
    narration: "You drink.",
    mood: "grim",
    changes: [
      { kind: "use_item", item: "healing potion", hp: 3, consumed: true, sparkle: 1 },
      { kind: "hp", delta: -2 },
      { kind: "gain_item", item: "key" },
      { kind: "lose_item", item: "rope" },
      { kind: "use_item", item: "lantern" },
    ],
  };
  expect(parseReply(raw)).toEqual({
    narration: "You drink.",
    changes: [
      { kind: "use_item", item: "healing potion", hp: 3, consumed: true },
      { kind: "hp", delta: -2 },
      { kind: "gain_item", item: "key" },
      { kind: "lose_item", item: "rope" },
      { kind: "use_item", item: "lantern" },
    ],
  });
  expect(parseReply({ roll: "climbing", value: 20 })).toEqual({ roll: "climbing" });
});

test("a reply with missing or wrong-typed fields is rejected whole: the player is told to send again, the log names what is wrong", () => {
  const narrated = (change: unknown) => ({ narration: "x", changes: [{ kind: "hp", delta: -1 }, change] });
  for (const [raw, where] of [
    ["You drink.", "not an object"],
    [null, "not an object"],
    [{ changes: [] }, "no narration"],
    [{ narration: "x", changes: "none" }, "changes is not a list"],
    [{ roll: "" }, "roll"],
    [narrated({ kind: "use_item" }), "changes[1] has no item"],
    [narrated({ kind: "hp", delta: "3" }), "changes[1] has no number delta"],
    [narrated({ kind: "teleport" }), "changes[1] has unknown kind"],
    [narrated({ kind: "use_item", item: "potion", hp: "3" }), "changes[1] has hp"],
    [narrated({ kind: "use_item", item: "potion", consumed: "yes" }), "changes[1] has consumed"],
    [narrated("heal"), "changes[1] is not an object"],
  ] as const)
    expect(() => parseReply(raw)).toThrow(expect.objectContaining({ message: UNUSABLE_REPLY, cause: expect.stringContaining(where) }));
});
