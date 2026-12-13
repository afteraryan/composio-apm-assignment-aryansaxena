#!/usr/bin/env node
/**
 * Scan git history for secrets before anything reaches a remote.
 *
 *   node scripts/secret-scan.mjs            scan every file version and commit message on every branch
 *   node scripts/secret-scan.mjs <rev>...   scan only what is reachable from these revisions
 *
 * Exits 1 and lists every hit if anything looks like a secret or a forbidden file. The pre-push hook
 * runs this, so a push with a hit is refused. Plain Node, no dependencies.
 */
import { execFileSync } from "node:child_process";

const git = (args, input) => execFileSync("git", args, { input, maxBuffer: 1 << 30 }).toString("utf8");

/** Content that looks like a credential. */
const PATTERNS = [
  ["Anthropic API key", /sk-ant-[A-Za-z0-9_-]{20,}/],
  ["OpenAI-style key", /\bsk-(?:proj-)?[A-Za-z0-9]{32,}/],
  ["GitHub token", /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})/],
  ["AWS access key", /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ["Google API key", /\bAIza[0-9A-Za-z_-]{35}\b/],
  ["Slack token", /\bxox[abpors]-[A-Za-z0-9-]{10,}/],
  ["Stripe live key", /\b[rs]k_live_[A-Za-z0-9]{16,}/],
  ["Airtable token", /\bpat[A-Za-z0-9]{14}\.[a-f0-9]{64}\b/],
  ["Notion token", /\b(?:secret_|ntn_)[A-Za-z0-9]{40,}/],
  ["Private key block", /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY/],
  ["JWT", /\beyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}/],
  ["Assigned secret", /\b(?:api[_-]?key|secret|password|passwd|client[_-]?secret|access[_-]?token|auth[_-]?token)\b["']?\s*[:=]\s*["'][A-Za-z0-9_\-./+=]{16,}["']/i],
  ["Personal email", /\b[A-Za-z0-9._%+-]+@(?:gmail|yahoo|outlook|hotmail|icloud|proton(?:mail)?)\.[a-z]{2,}\b/i],
];

/** Paths that must never be committed, whatever they contain. */
const FORBIDDEN_PATHS = [
  /(^|\/)\.env($|\.(?!example$))/,
  /(^|\/)\.claude\//,
  /(^|\/)research\//,
  // Run records of library guides (data/runs/<runId>.json) are committed next to their guides; the agent's full
  // conversation, its notes and every other run file stay out. Their contents are still scanned like any file.
  /(^|\/)data\/runs\/(?![a-z0-9][a-z0-9-]*\.json$)/,
  /\.(pem|key|p12|pfx|db|sqlite)$/i,
  /(^|\/)(credentials|secrets?)\.[a-z]+$/i,
];

/** Text that is allowed even though a pattern matches it (placeholders and docs). */
const ALLOW = [/["']your[_-][a-z_-]*["']/i, /\{\{[A-Z_]+\}\}/, /noreply@anthropic\.com/, /users\.noreply\.github\.com/, /example\.(com|org)/, /your[_-]?(api[_-]?)?key/i, /\.\.\./];

const revs = process.argv.slice(2);
const revArgs = revs.length ? revs : ["--all"];
const hits = [];

// Every blob (file version) reachable from the revisions, with the first path it had.
const objects = git(["rev-list", "--objects", ...revArgs]).split("\n").filter(Boolean);
const blobs = new Map();
for (const line of objects) {
  const sp = line.indexOf(" ");
  if (sp < 0) continue;
  const sha = line.slice(0, sp);
  const path = line.slice(sp + 1);
  if (FORBIDDEN_PATHS.some((re) => re.test(path))) hits.push(`forbidden path in history: ${path}`);
  if (!blobs.has(sha)) blobs.set(sha, path);
}
const types = git(["cat-file", "--batch-check=%(objectname) %(objecttype) %(objectsize)"], [...blobs.keys()].join("\n") + "\n")
  .split("\n")
  .filter(Boolean)
  .map((l) => l.split(" "));
for (const [sha, type, size] of types) {
  if (type !== "blob" || Number(size) > 20_000_000) continue;
  const text = git(["cat-file", "-p", sha]);
  if (text.includes("\u0000")) continue; // binary
  const path = blobs.get(sha);
  if (path === "scripts/secret-scan.mjs") continue; // this file lists the patterns themselves
  text.split("\n").forEach((line, i) => {
    for (const [name, re] of PATTERNS) {
      const m = line.match(re);
      if (m && !ALLOW.some((a) => a.test(m[0]))) hits.push(`${name}: ${path}:${i + 1}: ${m[0].slice(0, 12)}…`);
    }
  });
}

// Commit messages and author identities.
const log = git(["log", ...revArgs, "--format=%H%x00%an <%ae>%x00%cn <%ce>%x00%B%x01"]);
for (const entry of log.split("\u0001")) {
  const [sha, author, committer, body] = entry.trim().split("\u0000");
  if (!sha) continue;
  for (const [name, re] of PATTERNS) {
    for (const field of [author, committer, body ?? ""]) {
      const m = field.match(re);
      if (m && !ALLOW.some((a) => a.test(m[0]))) hits.push(`${name} in commit ${sha.slice(0, 7)}: ${m[0].slice(0, 12)}…`);
    }
  }
}

if (hits.length) {
  console.error(`Secret scan found ${hits.length} problem(s). Nothing should be pushed until they are removed from history:`);
  for (const h of [...new Set(hits)]) console.error("  - " + h);
  process.exit(1);
}
console.log(`Secret scan passed: ${blobs.size} file versions and ${log.split("\u0001").length - 1} commits checked.`);
