import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { StoryOver } from "./App";

test("the story-over question is answered with a focused button, so the keyboard reaches it", () => {
  const html = renderToStaticMarkup(<StoryOver onNewGame={() => {}} />);
  expect(html).toMatch(/<button type="button" autofocus="">[^<]+<\/button>/);
  expect(html).not.toContain("tabindex");
  expect(html).not.toContain("disabled");
});
