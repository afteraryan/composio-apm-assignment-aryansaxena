// Run with: npm test. Tests the rules for copying library guides onto the server's disk.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { decideGuide, decideLogo, isRunRecordFile, seedData } from "./seed";

const g = (generatedAt: string, extra: object = {}) => ({ slug: "x", generatedAt, ...extra });

test("a missing destination is copied", () => {
  assert.equal(decideGuide(g("2026-12-01T00:00:00Z"), null).action, "copy");
});
test("an invalid destination is replaced", () => {
  assert.equal(decideGuide(g("2026-12-01T00:00:00Z"), { slug: "x" }).action, "copy");
  assert.equal(decideGuide(g("2026-12-01T00:00:00Z"), { slug: "x", generatedAt: "nope" }).action, "copy");
  assert.equal(decideGuide(g("2026-12-01T00:00:00Z"), "text").action, "copy");
});
test("a strictly newer seed replaces the destination", () => {
  assert.equal(decideGuide(g("2026-12-02T00:00:00Z"), g("2026-12-01T00:00:00Z")).action, "copy");
});
test("an equal or older seed keeps the destination", () => {
  assert.equal(decideGuide(g("2026-12-01T00:00:00Z"), g("2026-12-01T00:00:00Z")).action, "keep");
  assert.equal(decideGuide(g("2026-11-01T00:00:00Z"), g("2026-12-01T00:00:00Z")).action, "keep");
});
test("an invalid seed is skipped, even when the destination is missing", () => {
  assert.equal(decideGuide(null, null).action, "skip");
  assert.equal(decideGuide({ slug: "x" }, g("2026-12-01T00:00:00Z")).action, "skip");
  assert.equal(decideGuide({ generatedAt: "2026-12-01T00:00:00Z" }, null).action, "skip");
});
test("timestamps are compared as dates, not as text", () => {
  assert.equal(decideGuide(g("2026-12-01T10:00:00+05:30"), g("2026-12-01T05:00:00Z")).action, "keep");
});
test("the same run with different content is copied: a recheck or a hand edit keeps generatedAt and runId", () => {
  const t = "2026-12-01T00:00:00Z";
  const d = decideGuide(g(t, { runId: "r1", v: "edited" }), g(t, { runId: "r1", v: "old" }));
  assert.equal(d.action, "copy");
  assert.match(d.reason, /same run/);
});
test("the same run with the same content is kept, whatever the key order", () => {
  const t = "2026-12-01T00:00:00Z";
  assert.equal(decideGuide({ slug: "x", generatedAt: t, runId: "r1", a: 1, b: { c: 2, d: 3 } }, { b: { d: 3, c: 2 }, a: 1, runId: "r1", generatedAt: t, slug: "x" }).action, "keep");
});
test("a different run is kept when it is not newer, even if the content differs", () => {
  const t = "2026-12-01T00:00:00Z";
  assert.equal(decideGuide(g(t, { runId: "r1", v: "seed" }), g(t, { runId: "r2", v: "disk" })).action, "keep");
  assert.equal(decideGuide(g(t, { runId: "r1", v: "seed" }), g("2026-12-03T00:00:00Z", { runId: "r2", v: "disk" })).action, "keep");
});
test("a strictly newer seed is copied even for a different run", () => {
  assert.equal(decideGuide(g("2026-12-05T00:00:00Z", { runId: "r1" }), g("2026-12-01T00:00:00Z", { runId: "r2" })).action, "copy");
});
test("without a run id, equal generatedAt and different content is copied; equal content is kept", () => {
  const t = "2026-12-01T00:00:00Z";
  assert.equal(decideGuide(g(t, { v: "edited" }), g(t, { v: "old" })).action, "copy");
  assert.equal(decideGuide(g(t, { v: "same" }), g(t, { v: "same" })).action, "keep");
  assert.equal(decideGuide(g(t, { runId: "r1", v: "edited" }), g(t, { v: "old" })).action, "copy", "a run id on one side only counts as no run id");
  assert.equal(decideGuide(g(t, { v: "seed" }), g("2026-12-03T00:00:00Z", { v: "disk" })).action, "keep", "an older seed never replaces a newer disk copy");
});
test("a logo is copied when missing or when its guide was replaced, otherwise kept", () => {
  assert.equal(decideLogo({ destHasLogoForSlug: false, guideCopied: false }).action, "copy");
  assert.equal(decideLogo({ destHasLogoForSlug: true, guideCopied: true }).action, "copy");
  assert.equal(decideLogo({ destHasLogoForSlug: true, guideCopied: false }).action, "keep");
});

function tmp() {
  return mkdtempSync(path.join(os.tmpdir(), "seed-test-"));
}
function put(file: string, content: string | object) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content));
}

test("seedData copies, keeps, skips, never deletes, and leaves no temp files", async () => {
  const seed = tmp();
  const data = tmp();
  try {
    put(path.join(seed, "guides/new.json"), { slug: "new", generatedAt: "2026-12-01T00:00:00Z" });
    put(path.join(seed, "guides/newer.json"), { slug: "newer", generatedAt: "2026-12-05T00:00:00Z", v: "seed" });
    put(path.join(seed, "guides/older.json"), { slug: "older", generatedAt: "2026-12-01T00:00:00Z", v: "seed" });
    put(path.join(seed, "guides/broken.json"), "{not json");
    put(path.join(seed, "logos/newer.png"), "seedlogo");
    put(path.join(seed, "logos/older.png"), "seedlogo");
    put(path.join(seed, "logos/fresh.svg"), "<svg/>");
    put(path.join(data, "guides/newer.json"), { slug: "newer", generatedAt: "2026-12-02T00:00:00Z", v: "disk" });
    put(path.join(data, "guides/older.json"), { slug: "older", generatedAt: "2026-12-03T00:00:00Z", v: "disk" });
    put(path.join(data, "guides/visitor.json"), { slug: "visitor", generatedAt: "2026-12-04T00:00:00Z" });
    put(path.join(data, "logos/newer.png"), "disklogo");
    put(path.join(data, "logos/older.png"), "disklogo");

    const r = await seedData(seed, data);
    assert.equal(r.skipped, 1);
    assert.equal(r.warnings.length, 1);
    assert.equal(JSON.parse(readFileSync(path.join(data, "guides/newer.json"), "utf8")).v, "seed");
    assert.equal(JSON.parse(readFileSync(path.join(data, "guides/older.json"), "utf8")).v, "disk");
    assert.ok(existsSync(path.join(data, "guides/new.json")));
    assert.ok(existsSync(path.join(data, "guides/visitor.json")));
    assert.ok(!existsSync(path.join(data, "guides/broken.json")));
    assert.equal(readFileSync(path.join(data, "logos/newer.png"), "utf8"), "seedlogo");
    assert.equal(readFileSync(path.join(data, "logos/older.png"), "utf8"), "disklogo");
    assert.ok(existsSync(path.join(data, "logos/fresh.svg")));
    assert.equal(readdirSync(path.join(data, "guides")).filter((f) => f.endsWith(".tmp")).length, 0);
    assert.equal(r.copied, 4); // new, newer, newer logo, fresh logo
    assert.equal(r.kept, 2); // older guide, older logo

    const again = await seedData(seed, data);
    assert.equal(again.copied, 0, "a second run changes nothing");
  } finally {
    rmSync(seed, { recursive: true, force: true });
    rmSync(data, { recursive: true, force: true });
  }
});

test("seedData does nothing when the seed and data directories are the same", async () => {
  const d = tmp();
  try {
    put(path.join(d, "guides/a.json"), { slug: "a", generatedAt: "2026-12-01T00:00:00Z" });
    const r = await seedData(d, d);
    assert.equal(r.same, true);
    assert.equal(r.copied, 0);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("seedData works when the data directory does not exist yet", async () => {
  const seed = tmp();
  const root = tmp();
  try {
    put(path.join(seed, "guides/a.json"), { slug: "a", generatedAt: "2026-12-01T00:00:00Z" });
    const r = await seedData(seed, path.join(root, "nested", "data"));
    assert.equal(r.copied, 1);
  } finally {
    rmSync(seed, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

test("seedData adds missing registration results and console screenshots, and keeps the disk's own", async () => {
  const seed = tmp();
  const data = tmp();
  const registrations = path.join(data, "registrations.json");
  try {
    put(path.join(seed, "registrations.json"), { "a.com": "seed", "b.com": "seed" });
    put(path.join(seed, "console-looks/a.jpg"), "seedshot");
    await seedData(seed, data);
    assert.deepEqual(JSON.parse(readFileSync(registrations, "utf8")), { "a.com": "seed", "b.com": "seed" });
    assert.equal(readFileSync(path.join(data, "console-looks/a.jpg"), "utf8"), "seedshot");

    put(registrations, { "b.com": "disk", "c.com": "disk" });
    await seedData(seed, data);
    assert.deepEqual(JSON.parse(readFileSync(registrations, "utf8")), { "a.com": "seed", "b.com": "disk", "c.com": "disk" });

    put(registrations, "{ damaged");
    assert.equal((await seedData(seed, data)).warnings.length, 1);
    assert.equal(readFileSync(registrations, "utf8"), "{ damaged");
  } finally {
    rmSync(seed, { recursive: true, force: true });
    rmSync(data, { recursive: true, force: true });
  }
});

test("walkthrough screenshots are copied when the disk has none, and not overwritten otherwise", async () => {
  const seed = mkdtempSync(path.join(os.tmpdir(), "seed-test-"));
  const data = mkdtempSync(path.join(os.tmpdir(), "seed-test-"));
  mkdirSync(path.join(seed, "walkthroughs", "acme"), { recursive: true });
  writeFileSync(path.join(seed, "walkthroughs", "acme", "t2.jpg"), "seed");
  writeFileSync(path.join(seed, "walkthroughs", "acme", "video-signup.mp4"), "video");
  writeFileSync(path.join(seed, "walkthroughs", "acme", "notes.txt"), "not served");
  await seedData(seed, data);
  assert.equal(readFileSync(path.join(data, "walkthroughs", "acme", "t2.jpg"), "utf8"), "seed");
  assert.equal(readFileSync(path.join(data, "walkthroughs", "acme", "video-signup.mp4"), "utf8"), "video", "method videos are copied too");
  assert.ok(!existsSync(path.join(data, "walkthroughs", "acme", "notes.txt")), "only files the server serves are copied");
  writeFileSync(path.join(data, "walkthroughs", "acme", "t2.jpg"), "disk");
  await seedData(seed, data);
  assert.equal(readFileSync(path.join(data, "walkthroughs", "acme", "t2.jpg"), "utf8"), "disk");
  rmSync(seed, { recursive: true, force: true });
  rmSync(data, { recursive: true, force: true });
});

test("run records of library guides are copied when the disk lacks them, and never replaced", async () => {
  const seed = mkdtempSync(path.join(os.tmpdir(), "seed-test-"));
  const data = mkdtempSync(path.join(os.tmpdir(), "seed-test-"));
  mkdirSync(path.join(seed, "runs"), { recursive: true });
  writeFileSync(path.join(seed, "runs", "acme-mx1.json"), "seed run");
  writeFileSync(path.join(seed, "runs", "acme-mx1.findings.json"), "notes");
  writeFileSync(path.join(seed, "runs", "acme-mx1.transcript.jsonl"), "conversation");
  await seedData(seed, data);
  assert.equal(readFileSync(path.join(data, "runs", "acme-mx1.json"), "utf8"), "seed run");
  assert.ok(!existsSync(path.join(data, "runs", "acme-mx1.findings.json")), "notes stay out");
  assert.ok(!existsSync(path.join(data, "runs", "acme-mx1.transcript.jsonl")), "the conversation stays out");
  writeFileSync(path.join(data, "runs", "acme-mx1.json"), "disk run");
  await seedData(seed, data);
  assert.equal(readFileSync(path.join(data, "runs", "acme-mx1.json"), "utf8"), "disk run", "a run on the disk is never replaced");
  assert.equal(isRunRecordFile("acme-mx1.json"), true);
  assert.equal(isRunRecordFile("acme-mx1.findings.json"), false);
  assert.equal(isRunRecordFile("../x.json"), false);
  rmSync(seed, { recursive: true, force: true });
  rmSync(data, { recursive: true, force: true });
});
