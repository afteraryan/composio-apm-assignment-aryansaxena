import type { Guide } from "@/lib/guide/schema";

type Cost = NonNullable<Guide["cost"]>;
type Moment = Cost["items"][number]["moment"];
type Item = Cost["items"][number];

export const PERIOD: Record<Item["period"], string> = { once: "once", month: "a month", year: "a year" };

function money(n: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency, maximumFractionDigits: n % 1 ? 2 : 0 }).format(n);
  } catch {
    return `${n} ${currency}`;
  }
}

export function rangeText(a: { min: number | null; max: number | null }, currency: string): string {
  if (a.min === null && a.max === null) return "Amount not published";
  if (a.min === a.max || a.max === null) return money(a.min ?? a.max ?? 0, currency);
  return `${money(a.min ?? 0, currency)} to ${money(a.max, currency)}`;
}

/**
 * What the Conditional label beside Cost says: who pays what. Guides written before cases existed list each cost that
 * applies only in some cases, with its price and who pays it.
 */
export function costCases(cost: Cost | null | undefined): { title: string; lines: { value?: string | null; text: string }[] }[] {
  if (!cost) return [];
  const groups = (["test", "launch"] as const).flatMap((m) => {
    const cases = (cost.cases ?? []).filter((c) => c.moment === m);
    return cases.length < 2 ? [] : [{ title: `Cost to ${m} depends on your case`, lines: cases.map((c) => ({ value: c.price, text: c.when })) }];
  });
  if (groups.length > 0) return groups;
  const items = cost.items.filter((i) => i.condition);
  if (items.length === 0) return [];
  const price = (i: Item) => (i.min === null && i.max === null ? "Price not published" : `${rangeText(i, i.currency)} ${PERIOD[i.period]}`);
  return [{ title: "Paid only in some cases", lines: items.map((i) => ({ value: price(i), text: `${i.label}. ${i.condition!.replace(/\.$/, "")}.` })) }];
}

/** An item the developer pays for. One whose highest price is 0 is something free that the guide lists, not a payment. */
const isPayment = (i: Item) => i.max !== 0;

/**
 * The cost headline shown in the sidebar and in the closed Cost section: "Free" when the writer says Free for both
 * moments and lists nothing to pay, otherwise the writer's own words for each moment. Code never rewrites them
 * (Aryan, 12 December 2026: code judging "Free" or "Paid" from words was wrong, as on Miro).
 */
export function costHeadline(cost: Cost): { free: true } | { free: false; test: string; launch: string } {
  const payments = cost.items.filter(isPayment);
  const free = payments.length === 0 && /^free$/i.test(cost.test.trim()) && /^free$/i.test(cost.launch.trim());
  if (free) return { free: true };
  return { free: false, test: cost.test, launch: cost.launch };
}
