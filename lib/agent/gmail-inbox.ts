/**
 * The walkthrough's Gmail inbox: one real Gmail account (GMAIL_ADDRESS, GMAIL_APP_PASSWORD, set as secrets only), with
 * one address per company through Gmail's "+" addresses (the account name, a plus sign and the company all arrive in
 * the same inbox).
 * Reads mail over IMAP with the app password, read-only, and only mail sent to this company's address after the
 * sign-up started. A small IMAP client of our own, so no package is added. The app password never leaves this file.
 */
import tls from "node:tls";
import type { Email } from "./throwaway-inbox";

export type GmailInbox = { address: string; since: Date };

/**
 * A Gmail inbox for this company when the account is set up, else null (the throwaway inbox is used then). plain: the
 * account's own address without a "+" part, for sites that refuse "+" addresses (mail to it is then not told apart by
 * company, only by time). run: a tag for this run, so each run signs up as a new person (name+company-run@...).
 */
export function gmailInbox(slug: string, opts: { plain?: boolean; run?: string } = {}): GmailInbox | null {
  const user = process.env.GMAIL_ADDRESS;
  if (!user || !process.env.GMAIL_APP_PASSWORD || !/^[^@+\s]+@gmail\.com$/i.test(user)) return null;
  const tag = slug.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 30) || "site";
  const [name, domain] = user.split("@");
  const run = opts.run ? `-${opts.run.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 12)}` : "";
  return { address: opts.plain ? user : `${name}+${tag}${run}@${domain}`, since: new Date(Date.now() - 2 * 60_000) };
}

const quote = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const imapDate = (d: Date) => `${d.getUTCDate()}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()}`;

/** Run IMAP commands one after another on one connection; returns each command's raw answer. */
async function imap(commands: string[]): Promise<string[]> {
  const sock = tls.connect({ host: "imap.gmail.com", port: 993, servername: "imap.gmail.com" });
  sock.setTimeout(30_000);
  let buf = "";
  let waiter: (() => void) | null = null;
  let failed: Error | null = null;
  sock.on("data", (d: Buffer) => {
    buf += d.toString("latin1");
    waiter?.();
  });
  sock.on("error", (e) => {
    failed = e;
    waiter?.();
  });
  sock.on("timeout", () => {
    failed = new Error("Gmail did not answer in time.");
    sock.destroy();
    waiter?.();
  });
  const until = async (done: () => boolean) => {
    while (!done()) {
      if (failed) throw failed;
      await new Promise<void>((r) => (waiter = r));
    }
  };
  try {
    await until(() => /\r\n/.test(buf));
    buf = "";
    const out: string[] = [];
    for (let i = 0; i < commands.length; i++) {
      const tag = `a${i + 1}`;
      sock.write(`${tag} ${commands[i]}\r\n`);
      await until(() => new RegExp(`(^|\\r\\n)${tag} (OK|NO|BAD)`).test(buf));
      const answer = buf;
      buf = "";
      if (!new RegExp(`(^|\\r\\n)${tag} OK`).test(answer)) {
        // Never echo a LOGIN command or its answer in detail: it holds the password.
        throw new Error(i === 0 ? "Gmail refused the sign-in (check GMAIL_ADDRESS and GMAIL_APP_PASSWORD)." : `Gmail refused a request: ${answer.slice(-160).trim()}`);
      }
      out.push(answer);
    }
    return out;
  } finally {
    sock.end();
  }
}

/** Decode quoted-printable or base64 text. */
function decodeBody(body: string, encoding: string): string {
  const e = encoding.toLowerCase();
  if (e === "base64") return Buffer.from(body.replace(/\s+/g, ""), "base64").toString("utf8");
  if (e === "quoted-printable")
    return Buffer.from(body.replace(/=\r?\n/g, "").replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))), "latin1").toString("utf8");
  return Buffer.from(body, "latin1").toString("utf8");
}
/** Decode "=?utf-8?B?...?=" and "=?utf-8?Q?...?=" words in a header. */
function decodeHeader(v: string): string {
  return v.replace(/=\?[^?]+\?([BQ])\?([^?]*)\?=/gi, (_, kind: string, s: string) =>
    kind.toUpperCase() === "B" ? Buffer.from(s, "base64").toString("utf8") : decodeBody(s.replace(/_/g, " "), "quoted-printable"),
  );
}
function headers(block: string): Record<string, string> {
  const h: Record<string, string> = {};
  for (const line of block.replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/)) {
    const m = line.match(/^([\w-]+):\s*(.*)$/);
    if (m) h[m[1].toLowerCase()] = m[2];
  }
  return h;
}
/** The plain text and HTML of one MIME message, walking multipart parts. */
export function parseMime(raw: string): { from: string; subject: string; text: string; html: string } {
  const split = (s: string) => {
    const i = s.search(/\r?\n\r?\n/);
    return i < 0 ? [s, ""] : [s.slice(0, i), s.slice(i).replace(/^\r?\n\r?\n/, "")];
  };
  let text = "";
  let html = "";
  const walk = (part: string, depth: number) => {
    const [head, body] = split(part);
    const h = headers(head);
    const type = (h["content-type"] ?? "text/plain").toLowerCase();
    const boundary = (h["content-type"] ?? "").match(/boundary="?([^";]+)"?/i)?.[1];
    if (type.startsWith("multipart/") && boundary && depth < 5) {
      for (const p of body.split(`--${boundary}`).slice(1)) if (!p.startsWith("--")) walk(p.replace(/^\r?\n/, ""), depth + 1);
      return;
    }
    const decoded = decodeBody(body, h["content-transfer-encoding"] ?? "");
    if (type.startsWith("text/html")) html += decoded;
    else if (type.startsWith("text/plain")) text += decoded;
  };
  walk(raw, 0);
  const [head] = split(raw);
  const h = headers(head);
  return { from: decodeHeader(h["from"] ?? ""), subject: decodeHeader(h["subject"] ?? ""), text, html };
}

/** The mail sent to this inbox's address since the sign-up started, newest first. Read-only (BODY.PEEK). */
export async function readGmail(inbox: GmailInbox): Promise<Email[]> {
  const user = process.env.GMAIL_ADDRESS ?? "";
  const pass = (process.env.GMAIL_APP_PASSWORD ?? "").replace(/\s+/g, "");
  const [, , search] = await imap([`LOGIN ${quote(user)} ${quote(pass)}`, "EXAMINE INBOX", `SEARCH SINCE ${imapDate(inbox.since)} TO ${quote(inbox.address)}`]);
  const ids = (search.match(/\* SEARCH([\d ]*)/)?.[1] ?? "").trim().split(/\s+/).filter(Boolean).slice(-10);
  if (!ids.length) return [];
  const fetches = await imap([`LOGIN ${quote(user)} ${quote(pass)}`, "EXAMINE INBOX", `FETCH ${ids.join(",")} (INTERNALDATE BODY.PEEK[])`]);
  const answer = fetches[2];
  const out: Email[] = [];
  const re = /\* (\d+) FETCH \(INTERNALDATE "([^"]+)" BODY\[\] \{(\d+)\}\r\n/g;
  for (let m = re.exec(answer); m; m = re.exec(answer)) {
    const start = m.index + m[0].length;
    // The literal's length counts bytes; the answer was read as latin1, one character per byte.
    const raw = answer.slice(start, start + Number(m[3]));
    const at = new Date(m[2]);
    if (at < inbox.since) continue;
    const p = parseMime(raw);
    out.push({ id: m[1], from: p.from, subject: p.subject, text: p.text, html: p.html, at: at.toISOString() });
  }
  return out.reverse();
}
