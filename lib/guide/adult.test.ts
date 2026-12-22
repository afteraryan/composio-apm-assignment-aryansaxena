import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import { test } from "node:test";
import knownApps from "../../data/known-apps.json";
import { runGuide } from "../agent/run";
import { SYSTEM, triage } from "../agent/triage";
import { ADULT_MESSAGE, isAdultName, isHiddenGuide } from "./adult";

test("known adult sites are recognised as a name, an address, a slug and a run id", () => {
  for (const s of ["Pornhub", "porn hub", "pornhub.com", "https://www.pornhub.com/webmasters", "xHamster", "x hamster", "xhamster43.desi", "XVideos api", "pornhub-mxz8bodd", "some-site.xxx", "https://a.porn/x"]) assert.ok(isAdultName(s), s);
});

test("no app on Composio's list and no library guide is taken for an adult site", async () => {
  const slugs = (await fs.readdir("data/guides")).map((f) => f.replace(/\.json$/, ""));
  const all = [...knownApps.apps.flatMap((a) => [a.name, a.slug]), ...slugs];
  assert.deepEqual(all.filter((n) => isAdultName(n)), []);
  for (const s of ["vapor network", "fix videos", "Essex County", "popcorn", "webcam", "", "钉钉"]) assert.ok(!isAdultName(s), s);
});

test("HIDDEN_GUIDES hides a guide by its slug and only that one", () => {
  process.env.HIDDEN_GUIDES = "foo, bar";
  try {
    assert.ok(isHiddenGuide("foo") && isHiddenGuide("bar"));
    assert.ok(!isHiddenGuide("foobar") && !isHiddenGuide("slack"));
  } finally {
    delete process.env.HIDDEN_GUIDES;
  }
});

test("a search for a known adult site is refused before a saved guide, triage or a run, for admins too", async () => {
  const never = async (): Promise<never> => {
    throw new Error("must not be called");
  };
  for (const admin of [false, true]) {
    const r = await runGuide("pornhub.com", { admin, refresh: admin, deps: { readGuide: never, triage: never, execute: never as never, library: never } });
    assert.deepEqual(r, { ok: false, error: ADULT_MESSAGE, httpStatus: 400 });
  }
});

test("an adult site only triage recognises is refused, and no run starts", async () => {
  const r = await runGuide("somesite", {
    deps: { readGuide: async () => null, library: async () => [], triageCache: new Map([["somesite", { ok: false as const, message: ADULT_MESSAGE, costUsd: 0 }]]), triage: undefined as never, execute: undefined as never },
  });
  assert.deepEqual(r, { ok: false, error: ADULT_MESSAGE, httpStatus: 400 });
});

test("triage is told once what adult content is", () => {
  assert.equal(SYSTEM.split("adultContent").length, 2);
  assert.equal(typeof triage, "function");
});
