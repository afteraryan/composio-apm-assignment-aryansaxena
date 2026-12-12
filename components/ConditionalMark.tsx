"use client";

/**
 * The "conditional" label: a value applies only in some cases. Pure CSS, so nothing resets it when the page
 * re-renders: hovering the label shows the cases, clicking it keeps them shown until you click elsewhere.
 * With a target, clicking opens (if collapsible) and scrolls smoothly to the section that explains the value instead
 * of pinning the pop-up. A refresh keeps the hash, and StepHashOpener opens that section again.
 * The click is kept from opening or closing a step row the label sits in.
 */
export type ConditionGroup = { title: string; lines: { value?: string | null; text: string }[] };

/**
 * target: the id of the section this value is explained in; clicking scrolls there smoothly.
 * groups: what the pop-up says, for a value that differs by case: a title, then one line per case with its own value.
 */
export default function ConditionalMark({ conditions = [], groups, target }: { conditions?: string[]; groups?: ConditionGroup[]; target?: string }) {
  const shown = groups ?? (conditions.length ? [{ title: "Only in some cases", lines: conditions.map((text) => ({ text }) as ConditionGroup["lines"][number]) }] : []);
  if (shown.length === 0) return null;
  return (
    <span
      className="conditional"
      tabIndex={0}
      role="button"
      aria-label={`Conditional. ${shown.map((g) => `${g.title}: ${g.lines.map((l) => [l.value, l.text].filter(Boolean).join(" ")).join("; ")}`).join(". ")}`}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        const el = e.currentTarget as HTMLElement;
        if (target) {
          // Scroll to the section that explains the value; do not pin the pop-up over it.
          el.blur();
          const section = document.getElementById(target);
          // A collapsible section (Time, Cost) is opened, so the click lands on its content.
          if (section instanceof HTMLDetailsElement) section.open = true;
          section?.scrollIntoView({ behavior: "smooth", block: "start" });
          history.replaceState(null, "", `#${target}`);
        } else {
          el.focus({ preventScroll: true });
        }
      }}
    >
      Conditional
      <span className="conditional-pop" role="tooltip">
        {shown.map((g) => (
          <span key={g.title} className="cond-group">
            <span className="cond-title">{g.title}</span>
            {g.lines.map((l) => (
              <span key={`${l.value} ${l.text}`} className="cond-line">
                {l.value && <span className="cond-value">{l.value}</span>}
                {l.text}
              </span>
            ))}
          </span>
        ))}
      </span>
    </span>
  );
}
