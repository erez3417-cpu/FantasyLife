import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { GameView } from "../server/db";
import { startingRecord } from "../server/engine/record";
import { GameScreen } from "./App";

const render = (game: GameView) =>
  renderToStaticMarkup(<GameScreen game={game} move={async () => {}} flag={async () => {}} newSession={async () => {}} onNewGame={() => {}} />);

const climbed: GameView = {
  id: 1,
  session: 1,
  record: startingRecord("Ayla"),
  moves: [{ seq: 1, action: "I climb the wall", roll: 14, narration: "Up you go.", applied: [], refused: [], session: 1, flag: null }],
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

test("each reply has a That's wrong button; a flagged reply shows its note instead", () => {
  const look = { ...climbed.moves[0]!, seq: 2, action: "I look", roll: null, flag: { note: "there was no wall" } };
  const html = render({ ...climbed, moves: [...climbed.moves, look] });
  expect(html.match(/<button type="button">That&#x27;s wrong<\/button>/g)).toHaveLength(1);
  expect(html).toMatch(/<li[^>]*>(?:(?!<\/li>).)*I look(?:(?!<\/li>).)*Flagged as wrong<\/strong>: there was no wall/);
  expect(html).not.toContain("tabindex");
});

test("a living character has a native New session button and sees the session number; a new session is marked in the story", () => {
  const next = { ...climbed.moves[0]!, seq: 2, session: 2 };
  const html = render({ ...climbed, session: 2, moves: [...climbed.moves, next] });
  expect(html).toContain('<button type="button">New session</button>');
  expect(html).toContain("<span>Session 2</span>");
  expect(html.match(/>New session<\/p>/g)).toHaveLength(1);
  expect(html).not.toContain("tabindex");
});
