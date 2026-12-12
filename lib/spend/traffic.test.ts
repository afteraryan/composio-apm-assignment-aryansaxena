import { test } from "node:test";
import assert from "node:assert/strict";
import { TrafficWatch } from "./traffic";

test("traffic alert fires once past the limit, then waits an hour", () => {
  let t = 0;
  const sent: string[] = [];
  const w = new TrafficWatch({ limit: 5, minutes: 5, notify: async (title) => void sent.push(title), now: () => t });
  for (let i = 0; i < 5; i++) assert.equal(w.hit(), false);
  assert.equal(w.hit(), true);
  assert.equal(w.hit(), false);
  assert.equal(sent.length, 1);
  t = 61 * 60_000;
  for (let i = 0; i < 5; i++) w.hit();
  assert.equal(w.hit(), true);
  assert.equal(sent.length, 2);
});

test("old requests drop out of the window", () => {
  let t = 0;
  const w = new TrafficWatch({ limit: 5, minutes: 5, notify: async () => {}, now: () => t });
  for (let i = 0; i < 5; i++) w.hit();
  t = 6 * 60_000;
  for (let i = 0; i < 5; i++) assert.equal(w.hit(), false);
});
