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
