"use client";
/**
 * "Time and cost of this run": the receipt button on the run rail and the pop-up it opens. The data comes from the
 * usage route once the run has ended; runs saved before usage was recorded have none, and then no button shows.
 */
import "./cost.css";
import { useEffect, useRef, useState, type AnimationEvent, type ReactNode } from "react";
import { buildReceipt, type Receipt, type UsageResponse } from "@/lib/spend/usage-view";

export type RunCost = { data: UsageResponse; receipt: Receipt };

/** Loads the run's usage once it has ended. Null until then, and for runs that have none. */
export function useRunCost(runId: string, ended: boolean): RunCost | null {
  const [cost, setCost] = useState<RunCost | null>(null);
  useEffect(() => {
    if (!ended) return;
    let live = true;
    fetch(`/api/runs/${encodeURIComponent(runId)}/usage`, { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<UsageResponse>) : null))
      .then((data) => {
        if (live && data?.usage?.queries?.length) setCost({ data, receipt: buildReceipt(data) });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [runId, ended]);
  return cost;
}

export const ReceiptIcon = ({ size = 14 }: { size?: number }) => (
  <svg className="rc-ic" viewBox="0 0 16 16" width={size} height={size} aria-hidden="true">
    <path d="M3.5 2.5h9v11l-1.8-1.1-1.8 1.1-1.9-1.1-1.8 1.1-1.7-1.1z" />
    <path d="M6 5.5h4M6 8h4M6 10.5h2" />
  </svg>
);

/** The button. `rail`: the narrow rail of a hidden run, with the cost under the icon. */
export function CostButton({ cost, onOpen, variant, tabIndex }: { cost: RunCost; onOpen: () => void; variant: "head" | "rail" | "body"; tabIndex?: number }) {
  const label = "Time and cost of this run";
  return (
    <button type="button" className={`rc-btn rc-btn-${variant}`} tabIndex={tabIndex} onClick={onOpen} aria-label={`${label}: ${cost.receipt.totalCost}`} aria-haspopup="dialog" title={label}>
      <ReceiptIcon size={variant === "rail" ? 15 : 14} />
      {variant === "body" && <span className="rc-btn-text">{label}</span>}
      <span className="rc-btn-cost">{cost.receipt.totalCost}</span>
    </button>
  );
}

const dateOf = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
};

/** The pop-up. Opens with a short rise and fade; closes the same way in reverse (Escape, the X, or a click outside). */
export function CostDialog({ cost, provider, logo, open, onClose }: { cost: RunCost; provider: string; logo: string | null; open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [closing, setClosing] = useState(false);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      setClosing(false);
      d.showModal();
    }
  }, [open]);

  const close = () => {
    const d = ref.current;
    if (!d || closing) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (still) {
      d.close();
      onClose();
      return;
    }
    setClosing(true);
  };
  const onAnimationEnd = (e: AnimationEvent) => {
    if (e.target !== ref.current || !closing) return;
    ref.current?.close();
    setClosing(false);
    onClose();
  };

  const { receipt: r, data } = cost;
  const research = r.stages.find((s) => s.key === "research");
  const notes: ReactNode[] = [];
  if (r.overlap) notes.push(research && research.steps.length > 1 ? "The searchers ran side by side, so their times overlap." : "Some steps ran side by side, so their times overlap.");
  notes.push(
    `Cached: input read from the prompt cache. New: input written to the cache. Costs are API list prices worked out by the Agent SDK${data.apiKeySource === "none" ? "; this run used a Claude subscription login, so nothing was billed per token." : "."}`,
  );
  if (r.unmeasured) notes.push("A step marked “no result” stopped before reporting its usage, so it is counted at its spending limit.");

  return (
    <dialog
      ref={ref}
      className={`rc-dialog${closing ? " is-closing" : ""}`}
      aria-labelledby="rc-title"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
      onAnimationEnd={onAnimationEnd}
    >
      {open && (
        <div className="rc-panel">
          <div className="rc-head">
            <h2 id="rc-title" className="rc-title">
              <ReceiptIcon size={18} />
              <span>Time and cost of this run:</span>
              {logo && <img className="rc-logo" src={logo} alt="" width={22} height={22} />}
              <span>{provider}</span>
              <span className="rc-date">{dateOf(data.startedAt)}</span>
            </h2>
            <button type="button" className="rc-x" onClick={close} aria-label="Close">
              <svg className="rc-ic" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                <path d="M4 4l8 8M12 4l-8 8" />
              </svg>
            </button>
          </div>

          <div className="rc-body">
            <div className="rc-receipt">
              <div className="rc-cols" aria-hidden="true">
                <span>STEP</span>
                <span className="rc-t">TIME</span>
                <span className="rc-c">COST</span>
              </div>
              {r.stages.map((s) => (
                <section key={s.key} className="rc-stage">
                  <div className="rc-row rc-stage-row">
                    <h3>{s.name}</h3>
                    <span className="rc-t">{s.time}</span>
                    <span className="rc-c">{s.cost}</span>
                  </div>
                  {s.steps.map((st) => (
                    <div key={st.name} className="rc-step">
                      <div className="rc-row">
                        <span className="rc-name">{st.name}</span>
                        <span className="rc-lead" aria-hidden="true" />
                        <span className="rc-t">{st.time}</span>
                        <span className="rc-c">{st.cost}</span>
                      </div>
                      {st.models.map((m) => (
                        <div key={m.name} className="rc-model">
                          <span className="rc-mname">{m.name}</span>
                          <span className="rc-tok">{m.tokens}</span>
                          <span className="rc-c">{m.cost}</span>
                        </div>
                      ))}
                      {st.unmeasured && !st.models.length && (
                        <div className="rc-model">
                          <span className="rc-mname">No result</span>
                          <span className="rc-tok">counted at its spending limit</span>
                          <span className="rc-c" />
                        </div>
                      )}
                    </div>
                  ))}
                </section>
              ))}

              <div className="rc-models">
                {r.byModel.map((m) => (
                  <div key={m.name} className="rc-row">
                    <span>{m.name}</span>
                    <span className="rc-lead" aria-hidden="true" />
                    <span className="rc-c">{m.cost}</span>
                  </div>
                ))}
              </div>
              <div className="rc-total">
                <span>Total</span>
                <span className="rc-tt">{r.totalTime}</span>
                <span className="rc-tt">{r.totalCost}</span>
              </div>
            </div>

            <div className="rc-notes">
              <svg className="rc-ic rc-note-ic" viewBox="0 0 16 16" width="13" height="13" role="img" aria-label="Notes">
                <circle cx="8" cy="8" r="6" />
                <path d="M8 7.2v4M8 4.8v.1" />
              </svg>
              <ul>
                {notes.map((n, i) => (
                  <li key={i}>{n}</li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}
    </dialog>
  );
}
