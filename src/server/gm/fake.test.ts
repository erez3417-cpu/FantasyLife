import { expect, test } from "bun:test";
import { startingRecord } from "../engine/record";
import { fakeProvider } from "./fake";

const input = (action: string) => ({ action, record: startingRecord("Ayla"), story: [] });

test("an action with no keyword gets a readable narration and no changes", async () => {
  expect(await fakeProvider.reply(input("I look around"))).toEqual({
    narration: expect.not.stringContaining("You I"),
    changes: [],
  });
});

test("climbing asks for a luck roll, then narrates from the engine's roll", async () => {
  expect(await fakeProvider.reply(input("I climb the wall"))).toEqual({ roll: "climbing" });
  expect(await fakeProvider.reply({ ...input("I climb the wall"), roll: { value: 14, for: "climbing" } })).toEqual({
    narration: expect.stringContaining("14"),
    changes: [],
  });
  expect(await fakeProvider.reply({ ...input("I climb the wall"), roll: { value: 3, for: "climbing" } })).toEqual({
    narration: expect.stringContaining("3"),
    changes: [{ kind: "hp", delta: -2 }],
  });
});
