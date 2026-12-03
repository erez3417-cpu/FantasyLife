import { expect, test } from "bun:test";
import type { Random } from "../engine/dice";
import { startingRecord, type RefusedChange, type WorldRecord } from "../engine/record";
import { keepItems, playTurn, type GmInput, type GmProvider } from ".";
import { UNUSABLE_REPLY } from "./reply";

const input: GmInput = { action: "I climb the crumbling wall", record: startingRecord("Ayla"), story: [] };

// A provider that gives the replies in order and keeps what it was asked.
function scripted(...replies: unknown[]): GmProvider & { asked: GmInput[] } {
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
// The move fails as unusable: the player is told to send again, and the cause (for the log) contains `reason`.
const unusable = (reason: string) => expect.objectContaining({ message: UNUSABLE_REPLY, cause: expect.stringContaining(reason) });
const noRandom: Random = () => {
  throw new Error("rolled without being asked");
};

test("a roll request: the engine rolls a d20, gives it to the game master, and returns it", async () => {
  const gm = scripted({ roll: "climbing" }, { narration: "Up you go.", changes: [] });
  const asked = { ...input, roll: { value: 14, for: "climbing" } };
  expect(await playTurn(gm, input, fixed(0.65))).toEqual({ narration: "Up you go.", roll: 14, asked, applied: [], refused: [], shortfalls: [], record: input.record });
  expect(gm.asked).toEqual([input, asked]);
});

test("a roll value the game master supplies is not used: the engine's roll wins", async () => {
  const gm = scripted({ roll: "climbing", value: 20 }, { narration: "You rolled a 20!", changes: [] });
  const turn = await playTurn(gm, input, fixed(0.1));
  expect(turn.roll).toBe(3);
  expect(gm.asked[1]!.roll).toEqual({ value: 3, for: "climbing" });
});

test("asking for a second roll in the same move is a bad reply", async () => {
  const gm = scripted({ roll: "climbing" }, { roll: "again" });
  await expect(playTurn(gm, input, fixed(0.5))).rejects.toThrow(unusable("asked for a roll a second time"));
});

test("a plain narration asks once, rolls nothing and returns no roll", async () => {
  const gm = scripted({ narration: "Nothing stirs.", changes: [] });
  expect(await playTurn(gm, input, noRandom)).toEqual({ narration: "Nothing stirs.", roll: null, asked: input, applied: [], refused: [], shortfalls: [], record: input.record });
  expect(gm.asked).toHaveLength(1);
});

// Ayla at 7 hit points, her potion already drunk.
const noPotion: WorldRecord = { character: { name: "Ayla", hp: 7, items: ["rope", "dagger"], dead: false } };
const drink: GmInput = { action: "I drink the potion", record: noPotion, story: [] };
const missingPotion: RefusedChange = { change: { kind: "use_item", item: "healing potion", hp: 3, consumed: true }, reason: "Ayla doesn't have healing potion" };

test("a refused change: the game master is asked once more, told what was refused, and its new narration is the move's", async () => {
  const gm = scripted(
    { narration: "You drink the potion.", changes: [{ kind: "use_item", item: "healing potion", hp: 3, consumed: true }, { kind: "hp", delta: -1 }] },
    { narration: "You reach for a potion, but you have none. You stub your toe.", changes: [{ kind: "hp", delta: -1 }] },
  );
  expect(await playTurn(gm, drink, noRandom)).toEqual({
    narration: "You reach for a potion, but you have none. You stub your toe.",
    roll: null,
    asked: drink,
    applied: [{ kind: "hp", delta: -1 }],
    refused: [missingPotion],
    shortfalls: [],
    record: { character: { ...noPotion.character, hp: 6 } },
  });
  expect(gm.asked).toEqual([drink, { ...drink, refused: [missingPotion] }]);
});

test("the re-ask after a refusal keeps the engine's roll", async () => {
  const gm = scripted(
    { roll: "grabbing the potion" },
    { narration: "You drink the potion.", changes: [{ kind: "use_item", item: "healing potion", hp: 3, consumed: true }] },
    { narration: "Your hand closes on nothing.", changes: [] },
  );
  const turn = await playTurn(gm, drink, fixed(0.65));
  expect(turn).toMatchObject({ narration: "Your hand closes on nothing.", roll: 14, applied: [] });
  expect(gm.asked[2]).toEqual({ ...drink, roll: { value: 14, for: "grabbing the potion" }, refused: [missingPotion] });
});

test("healing sent apart from removing a missing potion heals nothing: the whole reply is asked again", async () => {
  const separate = { narration: "You drink the potion and feel better.", changes: [{ kind: "hp", delta: 3 }, { kind: "lose_item", item: "healing potion" }] };
  const turn = await playTurn(scripted(separate, { narration: "You have no potion left.", changes: [] }), drink, noRandom);
  expect(turn.applied).toEqual([]);
  expect(turn.narration).toBe("You have no potion left.");

  await expect(playTurn(scripted(separate, separate), drink, noRandom)).rejects.toThrow(unusable("again proposed changes the record doesn't allow"));
});

test("a malformed reply fails the move, whether first, after a roll, or on the re-ask", async () => {
  const bad = { narration: "x", changes: [{ kind: "hp", delta: "3" }] };
  const refusedOnce = { narration: "You drink.", changes: [{ kind: "lose_item", item: "healing potion" }] };
  await expect(playTurn(scripted(bad), drink, noRandom)).rejects.toThrow(unusable("malformed"));
  await expect(playTurn(scripted({ roll: "luck" }, bad), drink, fixed(0.5))).rejects.toThrow(unusable("malformed"));
  await expect(playTurn(scripted(refusedOnce, bad), drink, noRandom)).rejects.toThrow(unusable("malformed"));
});

test("asking for a roll on the re-ask after a refusal is a bad reply", async () => {
  const gm = scripted({ narration: "You drink.", changes: [{ kind: "lose_item", item: "healing potion" }] }, { roll: "luck" });
  await expect(playTurn(gm, drink, noRandom)).rejects.toThrow(unusable("after its changes were refused"));
});

// At 10 / 10 the potion would be wasted; the move also finds a lantern.
const atFull: GmInput = { action: "I drink the potion and grab the lantern", record: startingRecord("Ayla"), story: [] };
const potion = { kind: "use_item", item: "healing potion", hp: 3, consumed: true } as const;
const lantern = { kind: "gain_item", item: "lantern" } as const;
const wasteful = { narration: "You drink and grab.", changes: [potion, lantern] };
const keptPotion: RefusedChange = { change: potion, reason: "Ayla chose to keep the healing potion instead of using it" };

test("keeping the item a move would waste: the game master is asked once more, told it was kept, and its new reply is the move", async () => {
  const gm = scripted(wasteful, { narration: "You pocket the potion and grab the lantern.", changes: [lantern] });
  const turn = await playTurn(gm, atFull, noRandom);
  expect(turn.shortfalls).toEqual([{ change: potion, effect: 0 }]);
  expect(await keepItems(gm, turn)).toEqual({
    narration: "You pocket the potion and grab the lantern.",
    roll: null,
    asked: atFull,
    applied: [lantern],
    refused: [],
    shortfalls: [],
    kept: [potion],
    record: { character: { name: "Ayla", hp: 10, items: ["healing potion", "rope", "dagger", "lantern"], dead: false } },
  });
  expect(gm.asked).toEqual([atFull, { ...atFull, refused: [keptPotion] }]);
});

test("the re-ask after keeping repeats the move's roll and its earlier refusals", async () => {
  const gm = scripted(
    { roll: "grabbing" },
    { narration: "You light the lantern and drink.", changes: [{ kind: "use_item", item: "lantern" }, potion] },
    { narration: "No lantern; you drink.", changes: [potion] },
    { narration: "No lantern; you keep the potion.", changes: [] },
  );
  const turn = await playTurn(gm, atFull, fixed(0.65));
  const kept = await keepItems(gm, turn);
  expect(kept).toMatchObject({ narration: "No lantern; you keep the potion.", roll: 14, refused: turn.refused, kept: [potion] });
  expect(gm.asked[3]).toEqual({ ...atFull, roll: { value: 14, for: "grabbing" }, refused: [...turn.refused, keptPotion] });
});

// Keeps the potion with `second` as the game master's reply to the re-ask.
const keepWith = async (second: unknown) => {
  const gm = scripted(wasteful, second);
  return keepItems(gm, await playTurn(gm, atFull, noRandom));
};

test("after keeping, a reply that uses or loses the kept item in any way fails the move", async () => {
  const fails = unusable("used or lost an item the player chose to keep");
  // Hurt first, so drinking the potion is no longer a waste: still the item the player kept.
  await expect(keepWith({ narration: "A cut; you drink.", changes: [{ kind: "hp", delta: -3 }, potion] })).rejects.toThrow(fails);
  await expect(keepWith({ narration: "You drop it.", changes: [{ kind: "lose_item", item: " Healing Potion" }] })).rejects.toThrow(fails);
  await expect(keepWith({ narration: "You sip.", changes: [{ kind: "use_item", item: "healing potion" }] })).rejects.toThrow(fails);
  await expect(keepWith(wasteful)).rejects.toThrow(fails);
});

test("after keeping, a reply that leaves the kept item alone is the move, other changes included", async () => {
  const turn = await keepWith({ narration: "A cut; you keep the potion and grab the lantern.", changes: [{ kind: "hp", delta: -3 }, lantern] });
  expect(turn.record.character).toEqual({ name: "Ayla", hp: 7, items: ["healing potion", "rope", "dagger", "lantern"], dead: false });
  expect(turn.kept).toEqual([potion]);
});

test("after keeping, a reply with a change the record doesn't allow fails the move", async () => {
  await expect(keepWith({ narration: "You light the lantern.", changes: [{ kind: "use_item", item: "lantern" }] })).rejects.toThrow(
    unusable("doesn't allow"),
  );
});
