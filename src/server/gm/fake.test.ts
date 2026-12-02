import { expect, test } from "bun:test";
import { startingRecord } from "../engine/record";
import { fakeProvider } from "./fake";

test("an action with no keyword gets a readable narration and no changes", async () => {
  const reply = await fakeProvider.reply({ action: "I look around", record: startingRecord("Ayla"), story: [] });
  expect(reply.narration).not.toContain("You I");
  expect(reply.changes).toEqual([]);
});
