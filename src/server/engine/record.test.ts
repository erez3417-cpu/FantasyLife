import { expect, test } from "bun:test";
import { applyChanges, hitPointChange, recordFrom, startingRecord, type ProposedChange, type WorldRecord } from "./record";

const drink = { kind: "use_item", item: "healing potion", hp: 3, consumed: true } as const;
const potion: ProposedChange[] = [drink];

test("drinking the potion at full health leaves 10 and still uses it up", () => {
  const out = applyChanges(startingRecord("Ayla"), potion);
  expect(out.record.character).toEqual({ name: "Ayla", hp: 10, items: ["rope", "dagger"], dead: false });
  expect(out.applied).toEqual(potion);
  expect(out.refused).toEqual([]);
});

test("using a held item with a bad hit point effect is refused and keeps the item", () => {
  const start = startingRecord("Ayla");
  const out = applyChanges(start, [{ kind: "use_item", item: "healing potion", hp: 0.5, consumed: true }]);
  expect(out.record).toEqual(start);
  expect(out.refused).toHaveLength(1);
});

test("using or losing an item the character doesn't have is refused and changes nothing", () => {
  const start = startingRecord("Ayla");
  const lantern: ProposedChange[] = [
    { kind: "use_item", item: "lantern" },
    { kind: "lose_item", item: "lantern" },
  ];
  const out = applyChanges(start, lantern);
  expect(out.record).toEqual(start);
  expect(out.applied).toEqual([]);
  expect(out.refused.map((r) => r.change)).toEqual(lantern);
});

test("each change sees the record left by the ones before it", () => {
  const out = applyChanges(startingRecord("Ayla"), [
    { kind: "lose_item", item: "Rope " },
    { kind: "use_item", item: "rope" },
  ]);
  expect(out.record.character.items).toEqual(["healing potion", "dagger"]);
  expect(out.refused.map((r) => r.change)).toEqual([{ kind: "use_item", item: "rope" }]);
});

test("hit points never go below 0", () => {
  expect(applyChanges(startingRecord("Ayla"), [{ kind: "hp", delta: -25 }]).record.character.hp).toBe(0);
});

test("a fractional or zero hit point change is refused", () => {
  const start = startingRecord("Ayla");
  const out = applyChanges(start, [
    { kind: "hp", delta: 1.5 },
    { kind: "hp", delta: 0 },
  ]);
  expect(out.record).toEqual(start);
  expect(out.refused).toHaveLength(2);
});

test("a blank item name is refused; a gained item is trimmed", () => {
  const out = applyChanges(startingRecord("Ayla"), [
    { kind: "gain_item", item: "  " },
    { kind: "gain_item", item: " lantern " },
  ]);
  expect(out.refused).toHaveLength(1);
  expect(out.record.character.items).toEqual(["healing potion", "rope", "dagger", "lantern"]);
});

test("the input record is not mutated", () => {
  const start = startingRecord("Ayla");
  const copy = structuredClone(start);
  applyChanges(start, [...potion, { kind: "gain_item", item: "lantern" }]);
  expect(start).toEqual(copy);
});

test("folding the moves' applied changes gives the same record as playing them one at a time", () => {
  const start = startingRecord("Ayla");
  const m1 = applyChanges(start, potion);
  const m2 = applyChanges(m1.record, [{ kind: "use_item", item: "potion" }, { kind: "hp", delta: -4 }]);
  expect(recordFrom(start, [m1.applied, m2.applied])).toEqual(m2.record);
});

const withHp = (hp: number): WorldRecord => {
  const start = startingRecord("Ayla");
  return { character: { ...start.character, hp } };
};

test("healing never goes above the starting 10 hit points; damage is unchanged", () => {
  const heal: ProposedChange = { kind: "hp", delta: 3 };
  expect(applyChanges(withHp(8), [heal]).record.character.hp).toBe(10);
  const atFull = applyChanges(withHp(10), [heal]);
  expect(atFull.record.character.hp).toBe(10);
  expect(atFull.applied).toEqual([heal]);
  const drank = applyChanges(withHp(8), potion);
  expect(drank.record.character).toMatchObject({ hp: 10, items: ["rope", "dagger"] });
  expect(drank.applied).toEqual(potion);
  expect(applyChanges(withHp(4), [{ kind: "hp", delta: -2 }]).record.character.hp).toBe(2);
});

test("death is final: a heal in the same move as the killing blow is refused", () => {
  const out = applyChanges(withHp(1), [{ kind: "hp", delta: -3 }, ...potion]);
  expect(out.record.character).toEqual({ name: "Ayla", hp: 0, items: ["healing potion", "rope", "dagger"], dead: true });
  expect(out.refused.map((r) => r.change)).toEqual(potion);
  expect(applyChanges(out.record, [{ kind: "hp", delta: 5 }]).record).toEqual(out.record);
});

test("a potion used up at 10 / 10 is a shortfall that added nothing; at 8 / 10 it added only 2", () => {
  const atFull = applyChanges(withHp(10), potion);
  expect(atFull.shortfalls).toEqual([{ change: drink, effect: 0 }]);
  expect(atFull.applied[0]).toBe(atFull.shortfalls[0]!.change); // the same object, so it can be taken out again
  expect(applyChanges(withHp(8), potion).shortfalls).toEqual([{ change: drink, effect: 2 }]);
});

test("no shortfall when the item gives its full effect, isn't used up, or no item is involved", () => {
  expect(applyChanges(withHp(5), potion).shortfalls).toEqual([]);
  expect(applyChanges(withHp(10), [{ kind: "use_item", item: "healing potion", hp: 3 }]).shortfalls).toEqual([]);
  expect(applyChanges(withHp(10), [{ kind: "hp", delta: 3 }]).shortfalls).toEqual([]);
  expect(applyChanges(withHp(10), [{ kind: "use_item", item: "rope", consumed: true }]).shortfalls).toEqual([]);
});

test("a move's hit point change is read from the records before and after it, not from the proposal", () => {
  const capped = applyChanges(withHp(8), potion);
  expect(hitPointChange(withHp(8), capped.record, capped.applied)).toEqual({ change: 2, now: 10 });
  const blow = applyChanges(withHp(2), [{ kind: "hp", delta: -3 }]);
  expect(hitPointChange(withHp(2), blow.record, blow.applied)).toEqual({ change: -2, now: 0 });
  const rope = applyChanges(withHp(8), [{ kind: "lose_item", item: "rope" }]);
  expect(hitPointChange(withHp(8), rope.record, rope.applied)).toBeNull();
});
