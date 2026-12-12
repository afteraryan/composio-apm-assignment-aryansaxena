import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { activeRunCount, queuedRunCount } from "@/lib/agent/run";
import { ADMIN_COOKIE, adminSecret, isAdmin } from "@/lib/spend/admin";
import { isDeployed, spendConfig } from "@/lib/spend/config";
import { getVisitors } from "@/lib/spend/visitor";
import { getLedger } from "@/lib/spend/ledger";
import { entryVisitorLabel } from "@/lib/spend/activity";

export const dynamic = "force-dynamic";
export const metadata = { title: "Spending", robots: { index: false, follow: false } };

const usd = (n: number) => `$${n.toFixed(2)}`;
const secs = (ms: number | null) => (ms === null ? "n/a" : `${Math.round(ms / 1000)} s`);

export default async function SpendPage({ searchParams }: { searchParams: Promise<{ wrong?: string | string[] }> }) {
  // On the server the page does not exist at all until an admin secret is configured.
  if (isDeployed() && !adminSecret()) notFound();
  const cookie = (await cookies()).get(ADMIN_COOKIE)?.value;
  if (!isAdmin({ cookie }, { openLocally: true })) {
    const { wrong } = await searchParams;
    return (
      <div>
        <h1>Log in</h1>
        <form method="post" action="/api/admin/spend/session">
          <p>
            <label htmlFor="password">Password</label>
            <br />
            <input id="password" name="password" type="password" autoComplete="current-password" required />
          </p>
          {wrong && <p className="notice">Wrong password.</p>}
          <button type="submit" className="btn btn-small">Log in</button>
        </form>
      </div>
    );
  }

  const s = await getLedger().snapshot();
  const running = activeRunCount();
  const waiting = queuedRunCount();
  const cfg = spendConfig();
  const guidesLeft = await getVisitors().balance({ perDay: cfg.dailyNewGuides, max: cfg.newGuidesBalanceMax });
  const recent = [...s.entries].reverse().slice(0, 60);

  return (
    <div>
      <h1>Spending</h1>
      <p className="muted small">Every dollar figure on this page is an estimate from the Agent SDK price table. It is not the bill. The Anthropic Console shows the real spend.</p>
      {!s.enforcing && <p className="notice">Limits are off because this is not the server. The record is still written.</p>}

      <h2>Is a run active right now</h2>
      <p className={running > 0 || waiting > 0 ? "notice" : undefined}>
        {running > 0 ? `Yes, ${running} run${running === 1 ? " is" : "s are"} in progress. Do not deploy now: a deploy cuts a run off.` : waiting > 0 ? "No run is in progress." : "No. It is safe to deploy."}
        {waiting > 0 && ` ${waiting} run${waiting === 1 ? " is" : "s are"} waiting for a free slot. A deploy would drop ${waiting === 1 ? "it" : "them"}.`}
      </p>

      <h2>Estimated spend this period</h2>
      <table className="stats">
        <tbody>
          <tr><th scope="row">Estimated total spent</th><td>{usd(s.totalUsd)} of the {usd(s.capUsd)} limit</td></tr>
          <tr><th scope="row">Estimated amount held for runs in progress or waiting</th><td>{usd(s.openReserveUsd)} ({s.activeRuns} open)</td></tr>
          <tr><th scope="row">Period started</th><td>{s.periodStart}</td></tr>
          <tr><th scope="row">Runs finished this period</th><td>{s.runCount}</td></tr>
          <tr><th scope="row">Runs finished today (UTC)</th><td>{s.runsToday}</td></tr>
          <tr><th scope="row">New guides left on the server</th><td>{guidesLeft} ({cfg.dailyNewGuides} added each day, up to {cfg.newGuidesBalanceMax})</td></tr>
          <tr><th scope="row">Alerts already sent for estimated spend of</th><td>{s.alertsSent.length ? s.alertsSent.map(usd).join(", ") : "none yet"} (thresholds: {s.alertUsd.map(usd).join(", ") || "none"})</td></tr>
          <tr><th scope="row">New runs stopped by the limit</th><td>{s.capAlertSent ? "Yes, the limit has stopped a run in this period" : "No"}</td></tr>
          {s.older.count > 0 && <tr><th scope="row">Older entries not listed below</th><td>{s.older.count} entries, estimated {usd(s.older.usd)}</td></tr>}
        </tbody>
      </table>

      <h2>Recent entries</h2>
      <div className="table-scroll">
        <table className="stats">
          <thead>
            <tr>
              <th scope="col">Time (UTC)</th>
              <th scope="col">App</th>
              <th scope="col">Visitor</th>
              <th scope="col">Kind</th>
              <th scope="col">Outcome</th>
              <th scope="col">Estimated cost</th>
              <th scope="col">Estimated cost by part</th>
              <th scope="col">Duration</th>
              <th scope="col">Login used</th>
            </tr>
          </thead>
          <tbody>
            {recent.length === 0 && (
              <tr><td colSpan={9}>Nothing recorded yet.</td></tr>
            )}
            {recent.map((e, i) => (
              <tr key={`${e.at}-${i}`}>
                <td>{e.at.replace("T", " ").slice(0, 19)}</td>
                <td>{e.slug ?? "n/a"}</td>
                <td>{entryVisitorLabel(e.visitor)}</td>
                <td>{e.kind}</td>
                <td>{e.outcome}</td>
                <td>{usd(e.costUsd)}</td>
                <td>{e.parts ? Object.entries(e.parts).filter(([, v]) => v).map(([k, v]) => `${k} ${usd(v as number)}`).join(", ") || "n/a" : "n/a"}{e.unmeasuredQueries ? ` (${e.unmeasuredQueries} not measured, counted at their limit)` : ""}</td>
                <td>{secs(e.durationMs)}</td>
                <td>{e.apiKeySource ?? "n/a"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2>Start a new period</h2>
      <p className="small">Use this when the monthly credit renews. It sets the estimated total to $0.00, clears the alerts already sent and the list above. Runs in progress keep their hold.</p>
      <form method="post" action="/api/admin/spend">
        <button type="submit" className="btn btn-small">Start a new period</button>
      </form>
    </div>
  );
}
