#!/usr/bin/env node
// Ships main to production: Railway watches the production branch and redeploys when it moves.
//
//   npm run ship                                   move production forward to main (fast-forward only)
//   npm run ship -- --rollback <commit> --yes      point production at an older commit (force, needs --yes)
//
// Uses only git through child_process with argument arrays, so it works in PowerShell, Git Bash and Linux.
import { execFileSync } from "node:child_process";
import { parseArgs, planRollback, planShip } from "./ship-logic.mjs";

function git(args, { allowFail = false } = {}) {
  try {
    return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch (e) {
    if (allowFail) return null;
    const detail = (e.stderr || e.message || "").toString().trim();
    console.error(`git ${args.join(" ")} failed:\n${detail}`);
    process.exit(1);
  }
}

function stop(message) {
  console.error(message);
  process.exit(1);
}

function gitOk(args) {
  try {
    execFileSync("git", args, { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function pushAndReport(args, sha) {
  console.log(`git ${args.join(" ")}`);
  try {
    execFileSync("git", args, { stdio: "inherit" });
  } catch {
    stop("The push failed. Nothing was changed on production.");
  }
  console.log(`\nproduction is now at ${sha.slice(0, 12)}.`);
  console.log("Railway deploys it in a few minutes. A run in progress on the server will be cut off by the restart.");
}

const opts = parseArgs(process.argv.slice(2));
if (opts.error) stop(opts.error);

git(["fetch", "origin"]);
const originMain = git(["rev-parse", "--verify", "origin/main"], { allowFail: true });
if (!originMain) stop("origin/main does not exist. Push main first (git push -u origin main).");
const originProduction = git(["rev-parse", "--verify", "--quiet", "refs/remotes/origin/production"], { allowFail: true });

if (opts.rollback) {
  const commit = git(["rev-parse", "--verify", "--quiet", `${opts.rollback}^{commit}`], { allowFail: true });
  const plan = planRollback({
    yes: opts.yes,
    commit,
    commitIsOnMain: commit ? gitOk(["merge-base", "--is-ancestor", commit, originMain]) : false,
    originProduction,
  });
  if (plan.action === "stop") stop(plan.message);
  console.log(plan.message);
  if (plan.action === "nothing") process.exit(0);
  // force-with-lease: fails if someone else moved production since we fetched, instead of overwriting it.
  const lease = originProduction ? `--force-with-lease=production:${originProduction}` : "--force";
  pushAndReport(["push", lease, "origin", `${commit}:refs/heads/production`], commit);
} else {
  const plan = planShip({
    branch: git(["rev-parse", "--abbrev-ref", "HEAD"]),
    clean: git(["status", "--porcelain"]) === "",
    localMain: git(["rev-parse", "--verify", "main"], { allowFail: true }),
    originMain,
    originProduction,
    productionIsAncestorOfMain: originProduction ? gitOk(["merge-base", "--is-ancestor", originProduction, originMain]) : false,
  });
  if (plan.action === "stop") stop(plan.message);
  console.log(plan.message);
  if (plan.action === "nothing") process.exit(0);
  console.log(`Commit: ${git(["log", "-1", "--format=%h %s", originMain])}`);
  // No --force here: if the remote moved in the meantime, git refuses and nothing changes.
  pushAndReport(["push", "origin", `${originMain}:refs/heads/production`], originMain);
}
