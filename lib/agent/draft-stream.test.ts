// Run with: npm test. The writer's streamed answer, read part by part, and the agent tags on events.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { DraftEventData, EventKind } from "../guide/schema";
import { emitAs } from "./context";
import { DraftStream, draftMessage } from "./draft-stream";

const guide = JSON.parse(readFileSync("data/guides/figma.json", "utf8"));
const answer = {
  provider: guide.provider,
  summary: guide.summary,
  overview: guide.overview,
  facts: guide.facts,
  steps: guide.steps.map((s: Record<string, unknown>) => ({ ...s, title: s.title })),
  blockers: guide.blockers,
  couldNotVerify: guide.couldNotVerify,
};

function feed(text: string, size: number): DraftEventData[] {
  const out: DraftEventData[] = [];
  const s = new DraftStream((d) => out.push(d));
  for (let i = 0; i < text.length; i += size) s.push(text.slice(i, i + size));
  return out;
}

test("every top-level field starts and finishes once, in order, whatever the fragment size", () => {
  const text = JSON.stringify(answer, null, 1);
  for (const size of [1, 3, 17, 400, text.length]) {
    const parts = feed(text, size);
    const tops = parts.filter((p) => p.key !== "steps" || p.step === undefined);
    assert.deepEqual(
      tops.map((p) => `${p.phase}:${p.key}`),
      Object.keys(answer).flatMap((k) => [`start:${k}`, `done:${k}`]),
      `fragment size ${size}`,
    );
  }
});

test("each step starts when its title is complete and finishes with its title", () => {
  const parts = feed(JSON.stringify(answer), 23).filter((p) => p.key === "steps" && p.step !== undefined);
  const n = guide.steps.length;
  assert.equal(parts.length, n * 2);
  for (let i = 0; i < n; i++) {
    const [start, done] = parts.filter((p) => p.step === i + 1);
    assert.deepEqual(start, { phase: "start", key: "steps", step: i + 1, title: guide.steps[i].title });
    assert.deepEqual(done, { phase: "done", key: "steps", step: i + 1, title: guide.steps[i].title, value: answer.steps[i] });
  }
});

test("a step is reported as it completes, before the rest of the answer arrives", () => {
  const text = JSON.stringify(answer);
  const cut = text.indexOf('"blockers"');
  const parts = feed(text.slice(0, cut), 50);
  assert.equal(parts.filter((p) => p.phase === "done" && p.step !== undefined).length, guide.steps.length);
  assert.ok(!parts.some((p) => p.key === "blockers"));
});

test("quotes, braces and escapes inside strings do not confuse it", () => {
  const tricky = { summary: 'He said "{[ not a key ]}" \\ and left', steps: [{ title: 'Click "Save" } then {', x: [1, { y: "]" }] }], end: true };
  const parts = feed(JSON.stringify(tricky), 2);
  assert.deepEqual(
    parts.map((p) => `${p.phase}:${p.key}${p.step ? `#${p.step}:${p.title}` : ""}`),
    ["start:summary", "done:summary", "start:steps", 'start:steps#1:Click "Save" } then {', 'done:steps#1:Click "Save" } then {', "done:steps", "start:end", "done:end"],
  );
});

test("text that is not a JSON object stops it quietly", () => {
  const out: DraftEventData[] = [];
  const s = new DraftStream((d) => out.push(d));
  s.push("Here is the guide: {");
  assert.equal(s.stopped, true);
  assert.deepEqual(out, []);
  assert.doesNotThrow(() => s.push('"summary": "x"}'));
});

test("draft messages are plain", () => {
  assert.equal(draftMessage({ phase: "start", key: "steps", step: 3, title: "Add the redirect URL" }), "Writing step 3: Add the redirect URL");
  assert.equal(draftMessage({ phase: "done", key: "timeNotes" }), "Wrote timeNotes");
  assert.equal(draftMessage({ phase: "restart" }), "The writer started its answer again");
});

test("emitAs tags every event with its agent and counts what it sees", () => {
  const seen: { kind: EventKind; extra: Record<string, unknown> }[] = [];
  const kinds: EventKind[] = [];
  const emit = emitAs((kind, _m, extra = {}) => seen.push({ kind, extra }), "reports", (k) => kinds.push(k));
  emit("search", "Searching: x");
  emit("read", "Reading: y", { url: "https://y" });
  assert.deepEqual(seen, [
    { kind: "search", extra: { agent: "reports" } },
    { kind: "read", extra: { url: "https://y", agent: "reports" } },
  ]);
  assert.deepEqual(kinds, ["search", "read"]);
});

test("a finished field the run page shows carries its value; other fields do not", () => {
  for (const size of [1, 29, 1000]) {
    const done = feed(JSON.stringify(answer), size).filter((p) => p.phase === "done" && p.step === undefined);
    const by = Object.fromEntries(done.map((p) => [p.key, p]));
    assert.deepEqual(by.overview.value, answer.overview, `fragment size ${size}`);
    assert.deepEqual(by.blockers.value, answer.blockers);
    assert.deepEqual(by.couldNotVerify.value, answer.couldNotVerify, "the last field, closed by the answer's own brace");
    assert.equal(by.summary.value, undefined);
    assert.equal(by.steps.value, undefined, "steps are sent one by one");
  }
});
