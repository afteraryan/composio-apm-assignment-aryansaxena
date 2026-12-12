/**
 * For scripts run on Aryan's laptop: load only the GMAIL_* settings from the main project's .env.local (git ignores it).
 * Never loads ANTHROPIC_API_KEY or anything else, and prints nothing. The server gets these as Railway variables.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

export function loadGmailSettings(): void {
  for (const file of [path.resolve(".env.local"), path.resolve("..", "..", "..", ".env.local")]) {
    if (!existsSync(file)) continue;
    for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*(GMAIL_[A-Z_]+)\s*=\s*(.*?)\s*$/);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
    }
    return;
  }
}
