// The decisions behind `npm run ship`, as pure functions so they can be tested without git.

/** Read the command line. Returns { rollback, yes, error }. */
export function parseArgs(argv) {
  const out = { rollback: null, yes: false, error: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--yes") out.yes = true;
    else if (a === "--rollback") {
      const v = argv[i + 1];
      if (!v || v.startsWith("--")) {
        out.error = "--rollback needs a commit, for example: npm run ship -- --rollback abc1234 --yes";
        return out;
      }
      out.rollback = v;
      i++;
    } else {
      out.error = `Unknown option: ${a}`;
      return out;
    }
  }
  if (out.yes && !out.rollback) out.error = "--yes only goes with --rollback.";
  return out;
}

/**
 * Decide what a normal ship does. Input facts:
 *   branch, clean (bool), localMain, originMain, originProduction (sha or null if the branch does not exist),
 *   productionIsAncestorOfMain (bool, only used when originProduction exists).
 * Returns { action: "stop" | "nothing" | "create" | "fast-forward", message }.
 */
export function planShip(f) {
  if (f.branch !== "main") return { action: "stop", message: `You are on "${f.branch}". Switch to main first: git switch main` };
  if (!f.clean) return { action: "stop", message: "The working tree has uncommitted changes. Commit or stash them first." };
  if (f.localMain !== f.originMain) {
    return {
      action: "stop",
      message: "Local main and origin/main are different commits. Push main first (git push origin main), or pull if the remote is ahead (git pull --ff-only).",
    };
  }
  if (!f.originProduction) return { action: "create", message: "The production branch does not exist on the remote yet. It will be created at this commit." };
  if (f.originProduction === f.originMain) return { action: "nothing", message: "production is already at this commit. Nothing to ship." };
  if (!f.productionIsAncestorOfMain) {
    return {
      action: "stop",
      message:
        "production has commits that main does not contain, so this would not be a fast-forward. " +
        "Look at what is on production: git log main..origin/production. Merge it into main (or, to throw it away on purpose, use --rollback <commit> --yes).",
    };
  }
  return { action: "fast-forward", message: "production will move forward to this commit." };
}

/**
 * Decide what a rollback does. Input facts: yes (bool), commit (full sha, or null if it does not exist),
 * commitIsOnMain (bool), originProduction (sha or null).
 */
export function planRollback(f) {
  if (!f.yes) return { action: "stop", message: "A rollback rewrites production, so it needs --yes. Re-run with --yes to confirm." };
  if (!f.commit) return { action: "stop", message: "That commit does not exist in this repository. Run git fetch origin and check the hash." };
  if (!f.commitIsOnMain) return { action: "stop", message: "That commit is not in the history of origin/main. Roll back only to a commit that was on main." };
  if (f.originProduction === f.commit) return { action: "nothing", message: "production is already at that commit." };
  return { action: "rollback", message: "production will be force-updated to that commit." };
}
