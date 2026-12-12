"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Guide } from "@/lib/guide/schema";
import { costHeadline, PERIOD, rangeText } from "./cost-headline";

type Cost = NonNullable<Guide["cost"]>;
type Item = Cost["items"][number];

/** The amount of one item, picking the plan that fits the usage the reader typed when the item has tiers. */
function amountOf(item: Item, usage: number | null): { min: number | null; max: number | null } {
  if (item.tiers && item.tiers.length > 0 && usage !== null) {
    const tier = item.tiers.find((t) => t.upTo === null || usage <= t.upTo) ?? item.tiers[item.tiers.length - 1];
    return { min: tier.amount, max: tier.amount };
  }
  return { min: item.min, max: item.max };
}

function ReceiptBody({ cost, usage, setUsage }: { cost: Cost; usage: number | null; setUsage?: (n: number | null) => void }) {
  const tierItem = cost.items.find((i) => i.tiers && i.tiers.length > 0);
  const totals = new Map<string, { min: number; max: number; currency: string; period: Item["period"]; unknown: boolean }>();
  for (const item of cost.items) {
    const a = amountOf(item, usage);
    const key = `${item.currency}-${item.period}`;
    const t = totals.get(key) ?? { min: 0, max: 0, currency: item.currency, period: item.period, unknown: false };
    if (a.min === null && a.max === null) t.unknown = true;
    t.min += a.min ?? 0;
    t.max += a.max ?? a.min ?? 0;
    totals.set(key, t);
  }
  const groups = (["test", "launch"] as const).map((m) => ({ m, items: cost.items.filter((i) => i.moment === m) })).filter((x) => x.items.length > 0);
  return (
    <div className="receipt-body">
      <p className="receipt-title">Cost</p>
      {tierItem && setUsage && (
        <label className="receipt-input">
          {tierItem.tierUnit ?? "Usage"}:{" "}
          <input type="number" min={0} value={usage ?? ""} onChange={(e) => setUsage(e.target.value === "" ? null : Number(e.target.value))} />
        </label>
      )}
      {groups.map(({ m, items }) => (
        <div key={m}>
          <p className="receipt-group">{m === "test" ? "To test" : "To launch"}</p>
          <ul>
            {items.map((item, i) => (
              <li key={i}>
                <span>{item.label}</span>
                <span>{amountOf(item, usage).min === null && amountOf(item, usage).max === null ? "Unknown" : `${rangeText(amountOf(item, usage), item.currency)} ${PERIOD[item.period]}`}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {[...totals.values()].map((t) => (
        <p key={`${t.currency}-${t.period}`} className="receipt-total">
          <span>Total {PERIOD[t.period]}</span>
          <span>{t.unknown ? "Unknown" : rangeText({ min: t.min, max: t.max }, t.currency)}</span>
        </p>
      ))}
      <p className="receipt-foot">Estimate. Check before you pay.</p>
    </div>
  );
}

/**
 * A label and its value on one line. When the value does not fit beside the label it wraps under it; the line then
 * gets "cost-wrapped", so the value sits left aligned under the label instead of right aligned.
 */
function Wrapping({ plain, children, onClick }: { plain: boolean; children: ReactNode; onClick?: () => void }) {
  const ref = useRef<HTMLElement | null>(null);
  const [wrapped, setWrapped] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => {
      const [label, amount] = [el.firstElementChild, el.lastElementChild] as (HTMLElement | null)[];
      if (!label || !amount) return;
      setWrapped(amount.offsetTop > label.offsetTop + 2);
    };
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const cls = `cost-line${plain ? " cost-plain" : ""}${wrapped ? " cost-wrapped" : ""}`;
  return plain ? (
    <span ref={(s) => { ref.current = s; }} className={cls}>
      {children}
    </span>
  ) : (
    <button ref={(b) => { ref.current = b; }} type="button" className={cls} onClick={onClick}>
      {children}
    </button>
  );
}

/**
 * Cost in the sidebar: one line per moment, "Free" when nothing is paid. Hovering a paid line shows the
 * breakdown as a receipt; clicking opens it in a window, where usage-based prices can be changed.
 */
export default function CostReceipt({ cost }: { cost: Cost }) {
  const tierItem = cost.items.find((i) => i.tiers && i.tiers.length > 0);
  const [usage, setUsage] = useState<number | null>(tierItem?.tiers?.[0]?.upTo ?? null);
  const dialog = useRef<HTMLDialogElement>(null);
  const head = costHeadline(cost);
  if (head.free) return <p className="side-value">Free</p>;

  const line = (label: string, value: string, hasItems: boolean) =>
    hasItems ? (
      <span className="cost-hover">
        <Wrapping plain={false} onClick={() => dialog.current?.showModal()}>
          <span>{label}</span> <span className="cost-amount">{value}</span>
        </Wrapping>
        <span className="cost-pop" role="tooltip">
          <ReceiptBody cost={cost} usage={usage} />
        </span>
      </span>
    ) : (
      <Wrapping plain>
        <span>{label}</span> <span className="cost-amount">{value}</span>
      </Wrapping>
    );

  return (
    <>
      {line("Test", head.test, cost.items.some((i) => i.moment === "test"))}
      {line("Launch", head.launch, cost.items.some((i) => i.moment === "launch"))}
      <dialog ref={dialog} className="cost-dialog" onClick={(e) => e.target === dialog.current && dialog.current?.close()}>
        <ReceiptBody cost={cost} usage={usage} setUsage={setUsage} />
        <form method="dialog" className="cost-close">
          <button className="btn btn-small">Close</button>
        </form>
      </dialog>
    </>
  );
}
