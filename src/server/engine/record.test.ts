import { expect, test } from "bun:test";
import { applyChanges, moveRefusal, recordFrom, startingRecord, type ProposedChange, type WorldRecord } from "./record";

const potion: ProposedChange[] = [{ kind: "use_item", item: "healing potion", hp: 3, consumed: true }];

test("drinking the potion heals 3 and uses it up", () => {
  const out = applyChanges(startingRecord("Ayla"), potion);
  expect(out.record.character).toEqual({ name: "Ayla", hp: 13, items: ["rope", "dagger"], dead: false });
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

test("a loss that reaches 0 hit points, clamped, marks the character dead", () => {
  const out = applyChanges(withHp(2), [{ kind: "hp", delta: -3 }]);
  expect(out.record.character).toMatchObject({ hp: 0, dead: true });
  expect(out.applied).toEqual([{ kind: "hp", delta: -3 }]);
});

test("death is final: a heal in the same move as the killing blow is refused", () => {
  const out = applyChanges(withHp(1), [{ kind: "hp", delta: -3 }, ...potion]);
  expect(out.record.character).toEqual({ name: "Ayla", hp: 0, items: ["healing potion", "rope", "dagger"], dead: true });
  expect(out.refused).toEqual([{ change: potion[0]!, reason: "Ayla is dead" }]);
  expect(applyChanges(out.record, [{ kind: "hp", delta: 5 }]).record).toEqual(out.record);
});

test("folding the moves rebuilds death too", () => {
  const moves: ProposedChange[][] = [[{ kind: "hp", delta: -1 }], [{ kind: "hp", delta: -3 }]];
  expect(recordFrom(withHp(2), moves).character).toMatchObject({ hp: 0, dead: true });
});

test("a living character may move; a dead one is refused with a message", () => {
  expect(moveRefusal(startingRecord("Ayla"))).toBeNull();
  const dead = applyChanges(withHp(1), [{ kind: "hp", delta: -1 }]).record;
  expect(moveRefusal(dead)).toBe("Ayla is dead and can take no more moves.");
});
