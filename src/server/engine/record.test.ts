import { expect, test } from "bun:test";
import { applyChanges, recordFrom, startingRecord, type ProposedChange } from "./record";

const potion: ProposedChange[] = [
  { kind: "hp", delta: 3 },
  { kind: "lose_item", item: "healing potion" },
];

test("a new character has 10 hit points and three items", () => {
  expect(startingRecord("Ayla")).toEqual({ character: { name: "Ayla", hp: 10, items: ["healing potion", "rope", "dagger"] } });
});

test("drinking the potion heals 3 and removes it", () => {
  const out = applyChanges(startingRecord("Ayla"), potion);
  expect(out.record.character).toEqual({ name: "Ayla", hp: 13, items: ["rope", "dagger"] });
  expect(out.applied).toEqual(potion);
  expect(out.refused).toEqual([]);
});

test("using or losing an item the character doesn't have is refused and changes nothing", () => {
  const start = startingRecord("Ayla");
  const out = applyChanges(start, [
    { kind: "use_item", item: "lantern" },
    { kind: "lose_item", item: "lantern" },
  ]);
  expect(out.record).toEqual(start);
  expect(out.applied).toEqual([]);
  expect(out.refused.map((r) => r.reason)).toEqual(["Ayla doesn't have lantern", "Ayla doesn't have lantern"]);
});

test("each change sees the record left by the ones before it", () => {
  const out = applyChanges(startingRecord("Ayla"), [
    { kind: "lose_item", item: "Rope " },
    { kind: "use_item", item: "rope" },
  ]);
  expect(out.record.character.items).toEqual(["healing potion", "dagger"]);
  expect(out.refused).toEqual([{ change: { kind: "use_item", item: "rope" }, reason: "Ayla doesn't have rope" }]);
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
