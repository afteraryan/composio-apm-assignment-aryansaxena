/**
 * Visitor identity and the daily limits: new guides per visitor, new guides for the whole server, and searches per visitor.
 *
 * Identity: the client address, hashed with a salt that is different every UTC day (HMAC of the day with a random secret
 * kept in spend/visitor-secret.json). Only the hash is stored, so the file holds no addresses and a visitor cannot be
 * followed from one day to the next.
 *
 * Which header: Railway's documentation lists X-Real-IP as the header that carries the client's address, and does not
 * document X-Forwarded-For. So X-Real-IP is used first. If it is missing, the LAST value of X-Forwarded-For is used:
 * a proxy appends the address it saw, while anything a visitor sends in that header comes before it, so the last value
 * is the one a visitor cannot choose. If neither exists, every such request counts as one visitor ("unknown").
 * To check on the real server: send one request and see whether the spend page shows one hash per person.
 *
 * IPv6: a visitor is hashed by the first 64 bits of the address (the /64 prefix), because one household or phone holds
 * a whole /64 and can switch addresses inside it freely. An IPv4-mapped IPv6 address counts as the IPv4 address.
 * The visitor id is computed only on the server. Locally the route passes a fixed id and no secret file is created.
 *
 * Counts live in spend/visitors.json. Per visitor (new guides and searches) they are for the current day only. The
 * server-wide limit is a balance of new guides that carries over: each UTC day adds a daily amount, starting a guide takes
 * one, and the balance never goes above a maximum. The file keeps the balance and the last UTC day that was topped up.
 * Files from before the carry-over held a per-day count (`newRuns`); they are converted on first use.
 * One process, one disk: changes go through a promise queue.
 */
import { createHmac, randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { dataDir } from "./config";

export function clientIp(headers: Pick<Headers, "get">): string {
  const real = headers.get("x-real-ip")?.trim();
  if (real) return real;
  const xff = headers.get("x-forwarded-for");
  if (xff) {
    const last = xff.split(",").map((s) => s.trim()).filter(Boolean).pop();
    if (last) return last;
  }
  return "unknown";
}

/** The part of an address that identifies a visitor: an IPv4 address as is, an IPv6 address as its /64 prefix. */
export function normalizeIp(raw: string): string {
  let ip = raw.trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  if (!ip.includes(":")) return ip;
  const dotted = ip.match(/^(.*:)(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (dotted) {
    const [a, b, c, d] = dotted.slice(2).map(Number);
    ip = `${dotted[1]}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = ip.split("::");
  if (halves.length > 2) return ip;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  if (fill < 0 || (halves.length === 1 && head.length !== 8)) return ip;
  const g = [...head, ...Array<string>(fill).fill("0"), ...tail].map((x) => parseInt(x || "0", 16));
  if (g.length !== 8 || g.some(Number.isNaN)) return ip;
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return `${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`;
  return `${g.slice(0, 4).map((x) => x.toString(16)).join(":")}::/64`;
}

/** `newRuns` is the old shape (guides started today on the server) and is only read, never written. */
type Counts = {
  day: string;
  counts: Record<string, number>;
  searches?: Record<string, number>;
  newRuns?: number;
  balance?: number;
  balanceDay?: string;
};

/** The server-wide balance: `perDay` is added each UTC day, and the balance never goes above `max`. */
export type ServerBalance = { perDay: number; max: number };

export type TakeResult = { ok: true; used: number; left: number } | { ok: false; used: number; reason: "visitor" | "daily" };

const DAY_MS = 24 * 60 * 60 * 1000;
const daysBetween = (from: string, to: string): number => {
  const n = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/**
 * Bring the balance up to date in `c` (in memory): convert the old shape, add one day's amount for every UTC day since
 * the last top-up, then cap. A fresh install starts with one day's amount. Returns the balance.
 */
function applyTopUps(c: Counts, today: string, s: ServerBalance): number {
  const max = Math.max(s.max, s.perDay);
  if (typeof c.balance !== "number" || typeof c.balanceDay !== "string") {
    // Old file: today's allowance minus what the old count says was used today (the old count belonged to c.day).
    const usedToday = c.day === today && typeof c.newRuns === "number" ? c.newRuns : 0;
    c.balance = Math.max(0, s.perDay - usedToday);
    c.balanceDay = today;
  } else {
    c.balance += daysBetween(c.balanceDay, today) * s.perDay;
    if (c.balanceDay < today) c.balanceDay = today;
  }
  c.balance = Math.min(c.balance, max);
  delete c.newRuns;
  return c.balance;
}

export class VisitorLimits {
  private readonly dir: string;
  private readonly now: () => Date;
  private chain: Promise<unknown> = Promise.resolve();
  private secret: string | null = null;

  constructor(o: { dir?: string; now?: () => Date } = {}) {
    this.dir = o.dir ?? path.join(dataDir(), "spend");
    this.now = o.now ?? (() => new Date());
  }

  private day(): string {
    return this.now().toISOString().slice(0, 10);
  }

  private async getSecret(): Promise<string> {
    if (this.secret) return this.secret;
    const file = path.join(this.dir, "visitor-secret.json");
    try {
      this.secret = (JSON.parse(await fs.readFile(file, "utf8")) as { secret: string }).secret;
    } catch {
      this.secret = randomBytes(32).toString("hex");
      await fs.mkdir(this.dir, { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      await fs.writeFile(tmp, JSON.stringify({ secret: this.secret }), "utf8");
      await fs.rename(tmp, file);
    }
    return this.secret;
  }

  /** The hashed visitor id for today. Safe to store and to show to the owner. */
  async idFor(ip: string): Promise<string> {
    const daySalt = createHmac("sha256", await this.getSecret()).update(this.day()).digest();
    return createHmac("sha256", daySalt).update(normalizeIp(ip)).digest("hex").slice(0, 16);
  }

  private async withCounts<T>(fn: (c: Counts) => T): Promise<T> {
    const step = this.chain.then(async () => {
      const file = path.join(this.dir, "visitors.json");
      let c: Counts = { day: this.day(), counts: {} };
      try {
        const read = JSON.parse(await fs.readFile(file, "utf8")) as Counts;
        if (read.day === c.day) c = read;
        else if (typeof read.balance === "number" && typeof read.balanceDay === "string") {
          // A new day: the per-visitor counts start again, the server balance carries over.
          c.balance = read.balance;
          c.balanceDay = read.balanceDay;
        }
      } catch {
        /* no file yet */
      }
      const result = fn(c);
      await fs.mkdir(this.dir, { recursive: true });
      const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
      await fs.writeFile(tmp, JSON.stringify(c), "utf8");
      await fs.rename(tmp, file);
      return result;
    });
    this.chain = step.catch(() => {});
    return step;
  }

  /**
   * Use one new guide. `ok: false` when the visitor already started `limit` new guides today (checked first), or when
   * `server` is given and the server balance is below one. Without `server` the balance is not used.
   * With no limit (`limit` is Infinity) the visitor is neither counted nor refused; only the server balance is used.
   */
  async take(id: string, limit: number, server?: ServerBalance): Promise<TakeResult> {
    return this.withCounts((c): TakeResult => {
      const used = c.counts[id] ?? 0;
      const today = this.day();
      const before = server ? applyTopUps(c, today, server) : 0;
      if (used >= limit) return { ok: false, used, reason: "visitor" };
      if (server && before < 1) return { ok: false, used, reason: "daily" };
      if (Number.isFinite(limit)) c.counts[id] = used + 1;
      if (server) c.balance = before - 1;
      return { ok: true, used: used + 1, left: server ? before - 1 : Infinity };
    });
  }

  /**
   * Give a slot back (a run that failed before any paid research). With `server` the balance gets one back, never
   * above the maximum. `counted` is false when the visitor has no limit, so nothing was counted for them.
   */
  async giveBack(id: string, server?: ServerBalance, counted = true): Promise<void> {
    await this.withCounts((c) => {
      if (counted) {
        if (!c.counts[id]) return;
        c.counts[id]--;
      }
      if (server) {
        const now = applyTopUps(c, this.day(), server);
        c.balance = Math.min(now + 1, Math.max(server.max, server.perDay));
      }
    });
  }

  /** The balance of new guides now, with pending daily top-ups applied in memory. Nothing is written. */
  async balance(server: ServerBalance): Promise<number> {
    await this.chain;
    let c: Counts = { day: this.day(), counts: {} };
    try {
      c = JSON.parse(await fs.readFile(path.join(this.dir, "visitors.json"), "utf8")) as Counts;
    } catch {
      /* no file yet: a fresh install */
    }
    return applyTopUps(c, this.day(), server);
  }

  /** Count one paid search (a triage call) for this visitor today. `ok: false` when the visitor is at `limit`. */
  async takeSearch(id: string, limit: number): Promise<{ ok: boolean; used: number }> {
    return this.withCounts((c) => {
      c.searches ??= {};
      const used = c.searches[id] ?? 0;
      if (used >= limit) return { ok: false, used };
      c.searches[id] = used + 1;
      return { ok: true, used: used + 1 };
    });
  }
}

const g = globalThis as unknown as { __guideVisitors?: VisitorLimits };
export const getVisitors = (): VisitorLimits => (g.__guideVisitors ??= new VisitorLimits());
