import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { GameView } from "../server/db";
import { startingRecord } from "../server/engine/record";
import { GameScreen } from "./App";

const render = (game: GameView) =>
  renderToStaticMarkup(<GameScreen game={game} move={async () => {}} onNewGame={() => {}} />);

const climbed: GameView = {
  id: 1,
  record: startingRecord("Ayla"),
  moves: [{ seq: 1, action: "I climb the wall", roll: 14, narration: "Up you go.", applied: [], refused: [] }],
};

test("a living character: the move's roll is shown with it, and the move form is there", () => {
  const html = render(climbed);
  expect(html).toMatch(/<li[^>]*>(?:(?!<\/li>).)*\b14\b(?:(?!<\/li>).)*<\/li>/);
  expect(html).toContain("<input");
  expect(html).not.toContain('role="status"');
});

test("the record shows hit points as current out of the maximum", () => {
  const wounded: GameView = { ...climbed, record: { character: { ...climbed.record.character, hp: 8 } } };
  expect(render(wounded)).toContain("Hit points: 8 / 10");
});

test("a dead character: shown as dead, and a focused button asks for a new game instead of the move form", () => {
  const dead: GameView = { ...climbed, record: { character: { ...climbed.record.character, hp: 0, dead: true } } };
  const html = render(dead);
  expect(html).toContain('role="status"');
  expect(html).not.toContain("<input");
  // A native, enabled button with focus: Enter or Space answers it from the keyboard.
  expect(html).toMatch(/<button type="button" autofocus="">[^<]+<\/button>/);
  expect(html).not.toContain("tabindex");
});
