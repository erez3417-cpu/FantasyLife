import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { GameState } from "../server/app";
import type { Move } from "../server/db";
import { startingRecord, type WorldRecord } from "../server/engine/record";
import { GameScreen } from "./App";

const render = (game: GameState) =>
  renderToStaticMarkup(
    <GameScreen game={game} move={async () => {}} answer={async () => {}} flag={async () => {}} newSession={async () => {}} onNewGame={() => {}} />,
  );

const move = (seq: number, m: Partial<Move> = {}): Move => ({
  seq,
  action: "act",
  roll: null,
  narration: "So it goes.",
  applied: [],
  refused: [],
  session: 1,
  flag: null,
  kept: [],
  hp: null,
  ...m,
});
const climbed: GameState = {
  id: 1,
  session: 1,
  record: startingRecord("Ayla"),
  moves: [move(1, { action: "I climb the wall", roll: 14, narration: "Up you go." })],
  question: null,
};
const withHp = (hp: number): WorldRecord => ({ character: { ...climbed.record.character, hp } });
const potion = { kind: "use_item", item: "healing potion", hp: 3, consumed: true } as const;

test("a living character: the move's roll is shown with it, and the move form is there", () => {
  const html = render(climbed);
  expect(html).toMatch(/<li[^>]*>(?:(?!<\/li>).)*\b14\b(?:(?!<\/li>).)*<\/li>/);
  expect(html).toContain("<input");
  expect(html).not.toContain('role="status"');
});

test("the record shows hit points as current out of the maximum", () => {
  expect(render({ ...climbed, record: withHp(8) })).toContain("Hit points: 8 / 10");
});

test("a dead character: shown as dead, and a focused button asks for a new game instead of the move form", () => {
  const dead: GameState = { ...climbed, record: { character: { ...climbed.record.character, hp: 0, dead: true } } };
  const html = render(dead);
  expect(html).toContain('role="status"');
  expect(html).not.toContain("<input");
  // A native, enabled button with focus: Enter or Space answers it from the keyboard.
  expect(html).toMatch(/<button type="button" autofocus="">[^<]+<\/button>/);
  expect(html).not.toContain("tabindex");
});

test("each reply has a That's wrong button; a flagged reply shows its note instead", () => {
  const look = move(2, { action: "I look", flag: { note: "there was no wall" } });
  const html = render({ ...climbed, moves: [...climbed.moves, look] });
  expect(html.match(/<button type="button">That&#x27;s wrong<\/button>/g)).toHaveLength(1);
  expect(html).toMatch(/<li[^>]*>(?:(?!<\/li>).)*I look(?:(?!<\/li>).)*Flagged as wrong<\/strong>: there was no wall/);
  expect(html).not.toContain("tabindex");
});

test("a living character has a native New session button and sees the session number; a new session is marked in the story", () => {
  const next = move(2, { session: 2 });
  const html = render({ ...climbed, session: 2, moves: [...climbed.moves, next] });
  expect(html).toContain('<button type="button">New session</button>');
  expect(html).toContain("<span>Session 2</span>");
  expect(html.match(/>New session<\/p>/g)).toHaveLength(1);
  expect(html).not.toContain("tabindex");
});

test("a move that would waste the potion: the question, with two native buttons and the first focused, instead of the move form", () => {
  const asked = (hp: number, effect: number): GameState => ({
    ...climbed,
    record: withHp(hp),
    question: { action: "I drink the potion", shortfalls: [{ change: potion, effect }] },
  });
  const full = render(asked(10, 0));
  expect(full).toContain("I drink the potion");
  expect(full).toContain("You&#x27;re at 10 / 10 hit points, so the healing potion would do nothing.");
  expect(full).toContain("Drink it anyway, or keep it?");
  // Native, enabled buttons, the first with focus: Enter or Space answers it, Tab reaches the other.
  expect(full).toMatch(/<button type="button" autofocus="">Drink it anyway<\/button><button type="button">Keep it<\/button>/);
  expect(full).not.toContain("<input");
  expect(full).not.toContain("tabindex");
  expect(render(asked(8, 2))).toContain("You&#x27;re at 8 / 10 hit points, so the healing potion would heal only 2.");
});

test("each move's hit point line shows what reached the record, never the proposal's amount", () => {
  const html = render({
    ...climbed,
    record: withHp(0),
    moves: [
      move(1, { applied: [potion], hp: { change: 2, now: 10 } }),
      move(2, { applied: [potion], hp: { change: 0, now: 10 } }),
      move(3, { kept: [potion] }),
      move(4, { applied: [{ kind: "hp", delta: -3 }], hp: { change: -2, now: 0 } }),
    ],
  });
  expect(html).toContain("used healing potion, used up, +2 hit points (now 10 / 10)");
  expect(html).toContain("used healing potion, used up, +0 hit points, already at full health");
  expect(html).toContain("You kept the healing potion.");
  expect(html).toContain("-2 hit points (now 0 / 10)");
  expect(html).not.toContain("+3");
  expect(html).not.toContain("-3");
});
