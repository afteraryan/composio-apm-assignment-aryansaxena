/**
 * Reads the writer's answer while it streams, as fragments of JSON text, and reports each part as it completes:
 * every top-level field ("overview", "timeNotes", ...) and every step of "steps" (with its title). A finished step,
 * and a finished field the run page shows while the guide is written (TEXT_KEYS), also carry their value, so the page
 * can show the text before the guide is checked (Aryan, 12 December 2026).
 *
 * It never parses the whole answer: it walks the characters once, keeping only a small stack, so each fragment costs
 * time in proportion to its own length. It is tolerant: text it cannot follow (for example an answer that does not
 * start with "{") makes it stop reporting, never throw. The caller treats its events as progress only.
 */
import type { DraftEventData } from "../guide/schema";

type Frame = {
  type: "object" | "array";
  /** In an object: the next string is a key. */
  expectKey: boolean;
  /** In an object: the key whose value is being read. */
  key: string | null;
  /** This object is one element of the top-level "steps" array. */
  step: number | null;
};

/** Top-level fields whose finished value is sent with their "done" event: the sections the run page draws early. */
export const TEXT_KEYS = new Set(["overview", "beforeYouStart", "alternateMethods", "blockers", "couldNotVerify"]);

export class DraftStream {
  private buf = "";
  private pos = 0;
  private stack: Frame[] = [];
  private inString = false;
  private escape = false;
  private stringStart = -1;
  private steps = 0;
  private titled = new Set<number>();
  private broken = false;
  /** Where the value of the top-level field being read starts in the buffer. */
  private valueStart = -1;
  private finished = false;

  constructor(private readonly onPart: (d: DraftEventData) => void) {}

  /** True once the text stopped looking like a JSON object; nothing more is reported. */
  get stopped(): boolean {
    return this.broken;
  }

  push(fragment: string): void {
    if (this.broken || this.finished || !fragment) return;
    this.buf += fragment;
    for (; this.pos < this.buf.length; this.pos++) {
      const ch = this.buf[this.pos];
      if (this.inString) {
        if (this.escape) this.escape = false;
        else if (ch === "\\") this.escape = true;
        else if (ch === '"') {
          this.inString = false;
          this.onString(this.stringStart, this.pos);
        }
        continue;
      }
      if (ch === " " || ch === "\n" || ch === "\r" || ch === "\t") continue;
      if (this.stack.length === 0) {
        if (ch !== "{") return this.stop();
        this.stack.push({ type: "object", expectKey: true, key: null, step: null });
        continue;
      }
      const top = this.stack[this.stack.length - 1];
      switch (ch) {
        case '"':
          this.inString = true;
          this.stringStart = this.pos;
          break;
        case ":":
          if (top.type === "object") top.expectKey = false;
          if (this.stack.length === 1) this.valueStart = this.pos + 1;
          break;
        case "{":
        case "[": {
          const isStep = ch === "{" && this.stack.length === 2 && top.type === "array" && this.stack[0].key === "steps";
          this.stack.push({ type: ch === "{" ? "object" : "array", expectKey: ch === "{", key: null, step: isStep ? ++this.steps : null });
          break;
        }
        case "}":
        case "]": {
          const closed = this.stack.pop()!;
          if ((ch === "}") !== (closed.type === "object")) return this.stop();
          if (closed.step !== null) this.onStepDone(closed.step, this.pos);
          if (this.stack.length === 0) {
            // The whole answer is complete: its last field too.
            if (closed.key) this.onPart(this.fieldDone(closed.key, this.pos));
            this.finished = true;
            return;
          }
          break;
        }
        case ",":
          if (top.type === "object") {
            if (this.stack.length === 1 && top.key) this.onPart(this.fieldDone(top.key, this.pos));
            top.expectKey = true;
            top.key = null;
          }
          break;
        default:
          // Numbers, true, false, null: nothing to report.
          break;
      }
    }
  }

  /** The "done" event of a top-level field, with its value when the run page shows it (the text ends before `end`). */
  private fieldDone(key: string, end: number): DraftEventData {
    if (!TEXT_KEYS.has(key) || this.valueStart < 0) return { phase: "done", key };
    try {
      return { phase: "done", key, value: JSON.parse(this.buf.slice(this.valueStart, end)) as unknown };
    } catch {
      return { phase: "done", key };
    }
  }

  private onString(start: number, end: number): void {
    const top = this.stack[this.stack.length - 1];
    if (!top || top.type !== "object") return;
    if (top.expectKey) {
      const key = parseString(this.buf.slice(start, end + 1));
      if (key === null) return;
      top.key = key;
      if (this.stack.length === 1) this.onPart({ phase: "start", key });
      return;
    }
    // A string value directly in a step object: its title starts the step.
    if (top.step !== null && top.key === "title" && !this.titled.has(top.step)) {
      const title = parseString(this.buf.slice(start, end + 1));
      if (title === null) return;
      this.titled.add(top.step);
      this.onPart({ phase: "start", key: "steps", step: top.step, title });
    }
  }

  private onStepDone(step: number, end: number): void {
    // Find where this step's object began, to read its title if it was not seen (for example a title after other fields).
    let title: string | undefined;
    let value: unknown;
    const start = this.findOpen(end);
    if (start >= 0) {
      try {
        const v = JSON.parse(this.buf.slice(start, end + 1)) as { title?: unknown };
        if (typeof v.title === "string") title = v.title;
        value = v;
      } catch {
        /* keep going without a title */
      }
    }
    this.onPart({ phase: "done", key: "steps", step, ...(title !== undefined ? { title } : {}), ...(value !== undefined ? { value } : {}) });
  }

  /** Index of the "{" that the "}" at `end` closes, scanning back over strings. Only used once per step. */
  private findOpen(end: number): number {
    let depth = 0;
    let inStr = false;
    for (let i = end; i >= 0; i--) {
      const ch = this.buf[i];
      if (inStr) {
        if (ch === '"' && !isEscaped(this.buf, i)) inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === "}" || ch === "]") depth++;
      else if (ch === "{" || ch === "[") {
        depth--;
        if (depth === 0) return i;
      }
    }
    return -1;
  }

  private stop(): void {
    this.broken = true;
  }
}

function isEscaped(s: string, i: number): boolean {
  let n = 0;
  for (let j = i - 1; j >= 0 && s[j] === "\\"; j--) n++;
  return n % 2 === 1;
}

function parseString(literal: string): string | null {
  try {
    const v = JSON.parse(literal);
    return typeof v === "string" ? v : null;
  } catch {
    return null;
  }
}

/** Plain message for a draft event's log line. */
export function draftMessage(d: DraftEventData): string {
  if (d.phase === "restart") return "The writer started its answer again";
  const what = d.key === "steps" && d.step ? `step ${d.step}${d.title ? `: ${d.title}` : ""}` : (d.key ?? "the answer");
  return d.phase === "start" ? `Writing ${what}` : `Wrote ${what}`;
}
