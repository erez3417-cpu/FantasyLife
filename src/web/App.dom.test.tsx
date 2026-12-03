// Screen tests that click: the screen runs in a browser-like page (happy-dom), with the server calls faked.
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { GameState } from "../server/app";
import { startingRecord } from "../server/engine/record";
import { GameScreen } from "./App";

beforeAll(() => {
  GlobalRegistrator.register();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(() => GlobalRegistrator.unregister());

const potion = { kind: "use_item", item: "healing potion", hp: 3, consumed: true } as const;
const asked: GameState = {
  id: 1,
  session: 1,
  record: startingRecord("Ayla"),
  moves: [],
  question: { action: "I drink the potion", shortfalls: [{ change: potion, effect: 0 }] },
};

test('a failed "Keep it" goes back to the move box, with the action still typed and the error shown', async () => {
  const message = "The game master's answer couldn't be used, so nothing happened. Your action is still here: send it again.";
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <GameScreen
        game={asked}
        move={async () => {}}
        answer={async () => { throw new Error(message); }}
        flag={async () => {}}
        newSession={async () => {}}
        onNewGame={() => {}}
      />,
    ),
  );
  const keep = [...container.querySelectorAll("button")].find((b) => b.textContent === "Keep it")!;
  await act(async () => keep.click());

  const input = container.querySelector("input")!;
  expect(input.value).toBe("I drink the potion");
  expect(container.querySelector('[role="alert"]')!.textContent).toBe(message);
  expect(container.textContent).not.toContain("Keep it");
  await act(async () => root.unmount());
  container.remove();
});
