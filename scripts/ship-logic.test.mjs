// Run with: npm test. Tests the decisions of `npm run ship` without touching git.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseArgs, planRollback, planShip } from "./ship-logic.mjs";

const base = { branch: "main", clean: true, localMain: "aaa", originMain: "aaa", originProduction: "bbb", productionIsAncestorOfMain: true };

test("ship fast-forwards production when everything is in order", () => {
  assert.equal(planShip(base).action, "fast-forward");
});
test("ship stops when not on main", () => {
  assert.equal(planShip({ ...base, branch: "feature" }).action, "stop");
});
test("ship stops on a dirty working tree", () => {
  assert.equal(planShip({ ...base, clean: false }).action, "stop");
});
test("ship stops when local main differs from origin/main and says to push", () => {
  const p = planShip({ ...base, localMain: "ccc" });
  assert.equal(p.action, "stop");
  assert.match(p.message, /Push main first/);
});
test("ship creates production when it does not exist yet", () => {
  assert.equal(planShip({ ...base, originProduction: null }).action, "create");
});
test("ship does nothing when production is already there", () => {
  assert.equal(planShip({ ...base, originProduction: "aaa" }).action, "nothing");
});
test("ship stops when production is not an ancestor of main", () => {
  const p = planShip({ ...base, productionIsAncestorOfMain: false });
  assert.equal(p.action, "stop");
  assert.match(p.message, /fast-forward/);
});
test("rollback needs --yes, an existing commit that is on main", () => {
  const f = { yes: true, commit: "ddd", commitIsOnMain: true, originProduction: "bbb" };
  assert.equal(planRollback(f).action, "rollback");
  assert.equal(planRollback({ ...f, yes: false }).action, "stop");
  assert.equal(planRollback({ ...f, commit: null }).action, "stop");
  assert.equal(planRollback({ ...f, commitIsOnMain: false }).action, "stop");
  assert.equal(planRollback({ ...f, originProduction: "ddd" }).action, "nothing");
});
test("arguments are parsed strictly", () => {
  assert.deepEqual(parseArgs([]), { rollback: null, yes: false, error: null });
  assert.deepEqual(parseArgs(["--rollback", "abc", "--yes"]), { rollback: "abc", yes: true, error: null });
  assert.ok(parseArgs(["--rollback"]).error);
  assert.ok(parseArgs(["--rollback", "--yes"]).error);
  assert.ok(parseArgs(["--yes"]).error);
  assert.ok(parseArgs(["--force"]).error);
});
