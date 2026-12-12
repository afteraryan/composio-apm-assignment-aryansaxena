import assert from "node:assert/strict";
import { test } from "node:test";
import { agentMenuItems, nextFocus, PROMPT_LABEL } from "./agent-menu";

test("the menu has the prompt, copy page and view as Markdown, in that order", () => {
  const items = agentMenuItems("slack");
  assert.deepEqual(items.map((i) => i.id), ["prompt", "page", "view"]);
  assert.equal(items[0].label, PROMPT_LABEL);
  assert.equal(PROMPT_LABEL, "Copy AI agent prompt");
});

test("each item points at the guide's own prompt and agent view", () => {
  const [prompt, page, view] = agentMenuItems("hugging-face");
  assert.equal("copyFrom" in prompt && prompt.copyFrom, "/api/guides/hugging-face?format=prompt");
  assert.equal("copyFrom" in page && page.copyFrom, "/guides/hugging-face.md");
  assert.equal("href" in view && view.href, "/guides/hugging-face.md");
});

test("a slug with odd characters cannot break out of the address", () => {
  const [, page] = agentMenuItems("a/b?c");
  assert.equal("copyFrom" in page && page.copyFrom, "/guides/a%2Fb%3Fc.md");
});

test("arrow keys move focus and wrap at both ends; other keys do nothing", () => {
  assert.equal(nextFocus(0, 3, "ArrowDown"), 1);
  assert.equal(nextFocus(2, 3, "ArrowDown"), 0);
  assert.equal(nextFocus(0, 3, "ArrowUp"), 2);
  assert.equal(nextFocus(1, 3, "Home"), 0);
  assert.equal(nextFocus(1, 3, "End"), 2);
  assert.equal(nextFocus(1, 3, "Enter"), null);
  assert.equal(nextFocus(0, 0, "ArrowDown"), null);
});
