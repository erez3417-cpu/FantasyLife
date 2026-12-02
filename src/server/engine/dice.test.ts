import { expect, test } from "bun:test";
import { rollD20 } from "./dice";

test("a d20 maps the random source onto 1 to 20", () => {
  expect(rollD20(() => 0)).toBe(1);
  expect(rollD20(() => 0.65)).toBe(14);
  expect(rollD20(() => 0.9999)).toBe(20);
});

test("every roll is a whole number from 1 to 20", () => {
  for (let i = 0; i < 1000; i++) {
    const r = rollD20(() => i / 1000);
    expect(Number.isInteger(r) && r >= 1 && r <= 20).toBe(true);
  }
});
