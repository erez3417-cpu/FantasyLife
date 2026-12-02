import { expect, test } from "bun:test";
import type { Random } from "../engine/dice";
import { startingRecord } from "../engine/record";
import { playTurn, type GmInput, type GmProvider, type GmReply } from ".";

const input: GmInput = { action: "I climb the crumbling wall", record: startingRecord("Ayla"), story: [] };

// A provider that gives the replies in order and keeps what it was asked.
function scripted(...replies: GmReply[]): GmProvider & { asked: GmInput[] } {
  const asked: GmInput[] = [];
  return {
    asked,
    async reply(i) {
      asked.push(i);
      const next = replies.shift();
      if (!next) throw new Error("asked more times than scripted");
      return next;
    },
  };
}
const fixed = (value: number): Random => () => value;
const noRandom: Random = () => {
  throw new Error("rolled without being asked");
};

test("a roll request: the engine rolls a d20, gives it to the game master, and returns it", async () => {
  const gm = scripted({ roll: "climbing" }, { narration: "Up you go.", changes: [] });
  expect(await playTurn(gm, input, fixed(0.65))).toEqual({ narration: "Up you go.", changes: [], roll: 14 });
  expect(gm.asked).toEqual([input, { ...input, roll: { value: 14, for: "climbing" } }]);
});

test("a roll value the game master supplies is not used: the engine's roll wins", async () => {
  const gm = scripted({ roll: "climbing", value: 20 } as GmReply, { narration: "You rolled a 20!", changes: [] });
  const turn = await playTurn(gm, input, fixed(0.1));
  expect(turn.roll).toBe(3);
  expect(gm.asked[1]!.roll).toEqual({ value: 3, for: "climbing" });
});

test("asking for a second roll in the same move is a bad reply", async () => {
  const gm = scripted({ roll: "climbing" }, { roll: "again" });
  await expect(playTurn(gm, input, fixed(0.5))).rejects.toThrow("second roll");
});

test("a plain narration asks once, rolls nothing and returns no roll", async () => {
  const gm = scripted({ narration: "Nothing stirs.", changes: [] });
  expect(await playTurn(gm, input, noRandom)).toEqual({ narration: "Nothing stirs.", changes: [], roll: null });
  expect(gm.asked).toHaveLength(1);
});
