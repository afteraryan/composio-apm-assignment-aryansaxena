// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { domainOf, suggest, type LibraryEntry } from "./suggest";
import { knownEntries, parentOf } from "./parents";
import { knownPairs } from "./entries";

const lib = (name: string, slug: string, host: string | null = null): LibraryEntry => ({
  slug,
  name,
  parent: parentOf(name),
  host,
  level: null,
  noOauth: false,
  logo: null,
});

const LIBRARY: LibraryEntry[] = [
  lib("Gmail", "gmail", "mail.google.com"),
  lib("Google Calendar", "google-calendar", "calendar.google.com"),
  lib("Dropbox", "dropbox", "dropbox.com"),
  lib("Figma", "figma", "figma.com"),
  lib("Notion", "notion", "notion.so"),
  lib("Slack", "slack", "slack.com"),
  lib("Trello", "trello", "trello.com"),
];

const KNOWN = knownEntries([
  ["Gmail", "gmail"],
  ["Google Drive", "googledrive"],
  ["Google Sheets", "googlesheets"],
  ["Google Docs", "googledocs"],
  ["Dribbble", "dribbble"],
  ["Drip", "drip"],
  ["Dropbox Sign", "dropbox_sign"],
  ["Jira", "jira"],
  ["Linear", "linear"],
  ["Outlook", "outlook"],
]);

const names = (r: ReturnType<typeof suggest>) => [...r.guides.map((g) => g.entry.name), ...r.known.map((k) => k.entry.name)];

test('"Google" returns every Google product in the library, including Gmail through its parent company', () => {
  const r = suggest("Google", LIBRARY, KNOWN);
  const lib = r.guides.map((g) => g.entry.name);
  assert.deepEqual(lib.sort(), ["Gmail", "Google Calendar"]);
  assert.equal(r.guides.find((g) => g.entry.name === "Gmail")?.match, "parent");
  // Name matches rank above parent matches.
  assert.equal(r.guides[0].entry.name, "Google Calendar");
  assert.ok(r.known.every((k) => k.entry.name.startsWith("Google")));
});

test('"Google" lists popular Google apps (Calendar, Drive, Sheets) before Google Ads and Google Keep', () => {
  const real = knownEntries(knownPairs);
  const r = suggest("Google", [], real);
  const shown = r.known.map((k) => k.entry.name);
  for (const popular of ["Google Calendar", "Google Drive", "Google Sheets"]) {
    assert.ok(shown.includes(popular), `${popular} is shown`);
    for (const rare of ["Google Ads", "Google Keep"]) {
      const at = shown.indexOf(rare);
      if (at >= 0) assert.ok(shown.indexOf(popular) < at, `${popular} before ${rare}`);
    }
  }
  assert.deepEqual(shown.slice(0, 3), ["Google Calendar", "Google Drive", "Google Sheets"]);
});

test("popularity only orders rows that match equally well", () => {
  // "Drive" is a word match in "Google Drive" and a name match in a made-up "Drivewise": the name match still wins.
  const r = suggest("drive", [], knownEntries([["Google Drive", "GOOGLEDRIVE"], ["Drivewise", "DRIVEWISE"]]));
  assert.deepEqual(r.known.map((k) => k.entry.name), ["Drivewise", "Google Drive"]);
});

test("run-together source names are shown and matched as proper names", () => {
  const real = knownEntries(knownPairs);
  const forms = real.find((k) => k.slug === "GOOGLEFORMS");
  assert.equal(forms?.name, "Google Forms");
  assert.equal(forms?.parent, "Google");
  assert.equal(real.find((k) => k.slug === "GOOGLECONTACTS")?.name, "Google Contacts");
  assert.ok(!real.some((k) => /^Google[a-z]/.test(k.name)));
  assert.deepEqual(suggest("forms", [], real).known.map((k) => k.entry.name).includes("Google Forms"), true);
  assert.equal(suggest("Google Forms", [], real).research, null);
});

test('"Gmail" returns Gmail first and does not repeat it as a known app', () => {
  const r = suggest("Gmail", LIBRARY, KNOWN);
  assert.equal(r.guides[0].entry.name, "Gmail");
  assert.equal(r.guides[0].match, "exact");
  assert.ok(!r.known.some((k) => k.entry.slug === "gmail"));
  assert.equal(r.research, null);
});

test('"DR" returns the names that start with DR, library first', () => {
  const r = suggest("DR", LIBRARY, KNOWN);
  assert.deepEqual(r.guides.map((g) => g.entry.name), ["Dropbox"]);
  // Names that start with DR first, then names with a later word starting with DR.
  assert.deepEqual(r.known.map((k) => k.entry.name), ["Drip", "Dribbble", "Dropbox Sign", "Google Drive"]);
  assert.ok(names(r).slice(0, 4).every((n) => n.toLowerCase().startsWith("dr")));
});

test("matching ignores case and matches the start of any word", () => {
  assert.deepEqual(suggest("cal", LIBRARY, KNOWN).guides.map((g) => g.entry.name), ["Google Calendar"]);
  assert.deepEqual(suggest("sLaCk", LIBRARY, KNOWN).guides.map((g) => g.entry.name), ["Slack"]);
});

test("a website matches by domain, with or without https and www", () => {
  assert.deepEqual(suggest("figma.com", LIBRARY, KNOWN).guides.map((g) => g.entry.name), ["Figma"]);
  assert.deepEqual(suggest("https://www.notion.so", LIBRARY, KNOWN).guides.map((g) => g.entry.name), ["Notion"]);
  assert.deepEqual(suggest("linear.app", LIBRARY, KNOWN).known.map((k) => k.entry.name), ["Linear"]);
  assert.equal(domainOf("Google Calendar"), null);
  assert.equal(domainOf("https://www.notion.so/product"), "notion.so");
});

test("a parent company finds products in the known list too", () => {
  const r = suggest("atlassian", LIBRARY, KNOWN);
  assert.deepEqual(r.guides.map((g) => g.entry.name), ["Trello"]);
  assert.deepEqual(r.known.map((k) => k.entry.name), ["Jira"]);
});

test("library guides rank above known apps and are never crowded out by the cap", () => {
  const manyKnown = knownEntries(Array.from({ length: 30 }, (_, i) => [`Dropzone ${i}`, `dropzone${i}`] as [string, string]));
  const r = suggest("dro", LIBRARY, manyKnown, 4);
  assert.equal(r.guides[0].entry.name, "Dropbox");
  assert.equal(r.guides.length + r.known.length, 4);
});

test("the list is capped", () => {
  const manyLib = Array.from({ length: 12 }, (_, i) => lib(`Acme ${i}`, `acme-${i}`));
  const r = suggest("acme", manyLib, KNOWN);
  assert.equal(r.guides.length, 8);
  assert.equal(r.known.length, 0);
});

test("the Research row appears unless the text names a library guide or known app exactly", () => {
  assert.equal(suggest("Quuxly", LIBRARY, KNOWN).research, "Quuxly");
  assert.equal(suggest("  Dro  ", LIBRARY, KNOWN).research, "Dro");
  assert.equal(suggest("slack", LIBRARY, KNOWN).research, null);
  assert.equal(suggest("Jira", LIBRARY, KNOWN).research, null);
  assert.equal(suggest("figma.com", LIBRARY, KNOWN).research, "figma.com");
  assert.deepEqual(suggest("   ", LIBRARY, KNOWN), { guides: [], known: [], research: null });
});

test("a made-up name gives only the Research row", () => {
  const r = suggest("Zorblatt", LIBRARY, KNOWN);
  assert.equal(r.guides.length + r.known.length, 0);
  assert.equal(r.research, "Zorblatt");
});

test("a misspelling with no other match suggests the close library guide, and still offers to research the text", () => {
  for (const typed of ["notoin", "slak", "dropbx"]) {
    const r = suggest(typed, LIBRARY, KNOWN);
    assert.equal(r.guides[0]?.match, "typo", typed);
    assert.equal(r.research, typed);
  }
  assert.equal(suggest("notoin", LIBRARY, KNOWN).guides[0].entry.slug, "notion");
});

test("no typo suggestions when the text matches something the usual way", () => {
  assert.ok(suggest("slac", LIBRARY, KNOWN).guides.every((g) => g.match !== "typo"));
});
