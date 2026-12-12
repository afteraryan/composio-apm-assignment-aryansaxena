/**
 * Warns the owner's phone when the site gets far more requests than normal, which may mean a flood of visits.
 * Nothing is blocked: this only sends an alert. The Railway hard usage limit is what stops the bill.
 *
 * Requests are counted in one-minute buckets in memory. When the requests of the last TRAFFIC_ALERT_MINUTES
 * minutes pass TRAFFIC_ALERT_REQUESTS, one alert goes out, and no other for an hour. A restart clears the count.
 */
import { sendNtfy, type Notifier } from "./notify";

const HOUR_MS = 60 * 60 * 1000;

export type TrafficOptions = { limit: number; minutes: number; notify: Notifier; now?: () => number };

export class TrafficWatch {
  private buckets = new Map<number, number>();
  private lastAlert = -Infinity;
  constructor(private o: TrafficOptions) {}

  /** Count one request. Returns true when this request sent an alert. */
  hit(): boolean {
    const now = (this.o.now ?? Date.now)();
    const minute = Math.floor(now / 60_000);
    this.buckets.set(minute, (this.buckets.get(minute) ?? 0) + 1);
    let total = 0;
    for (const [m, n] of this.buckets) {
      if (m <= minute - this.o.minutes) this.buckets.delete(m);
      else total += n;
    }
    if (total <= this.o.limit || now - this.lastAlert < HOUR_MS) return false;
    this.lastAlert = now;
    const msg = `${total} requests in the last ${this.o.minutes} minutes (alert level ${this.o.limit}). This may be a flood of visits. Check Railway's metrics and usage. No other traffic alert for an hour.`;
    void Promise.resolve(this.o.notify("Traffic spike on the live site", msg)).catch((e) => console.warn("[alert] traffic alert failed", e));
    return true;
  }
}

const num = (v: string | undefined, d: number) => (v && Number(v) > 0 ? Number(v) : d);

let watch: TrafficWatch | null = null;
/** The server's one watcher, set from TRAFFIC_ALERT_REQUESTS (default 600) and TRAFFIC_ALERT_MINUTES (default 5). */
export function trafficWatch(): TrafficWatch {
  watch ??= new TrafficWatch({ limit: num(process.env.TRAFFIC_ALERT_REQUESTS, 600), minutes: num(process.env.TRAFFIC_ALERT_MINUTES, 5), notify: sendNtfy });
  return watch;
}
