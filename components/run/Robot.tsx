/**
 * The pixel robot of each agent: the app's agent icon (Pixelarticons robot), split into body, antenna light and eyes,
 * holding a tool that says what it is doing. Drawn on a 2 unit cell grid; the box is fixed (36 by 22 with headroom for
 * the hop), so the text beside it never moves. Frames come from the shared 8 fps clock (clock.ts), never per component.
 */
import type { Tool } from "@/lib/run-view/model";

const cells = (x0: number, y0: number, list: number[][]) => list.map(([cx, cy]) => `M${x0 + cx * 2} ${y0 + cy * 2}h2v2h-2z`).join("");
// The tool sits right of the robot, one empty cell away, on the same 2 unit grid.
const TX = 25;
const TY = 9;
const LENS = [[1, 0], [2, 0], [0, 1], [3, 1], [0, 2], [3, 2], [1, 3], [2, 3], [4, 4], [5, 5]];
const PEN = [[4, 0], [3, 1], [2, 2], [1, 3], [0, 4]];
const GLOBE = [[1, 0], [2, 0], [3, 0], [0, 1], [4, 1], [0, 2], [4, 2], [0, 3], [4, 3], [1, 4], [2, 4], [3, 4]];
const TICK = [[0, 2], [1, 3], [2, 2], [3, 1], [4, 0]];

type BotTool = "globe" | "search" | "pencil" | "quote" | "check";
const TOOLS: Record<BotTool, string[]> = {
  // The meridian moves across: the globe turns.
  globe: [1, 2, 3].map((c) => cells(TX, TY, [...GLOBE, [c, 1], [c, 2], [c, 3]])),
  // The magnifier: the whole lens sweeps 2 units.
  search: [cells(TX - 2, TY - 2, LENS)],
  // A 2 unit scribble: the mark grows.
  pencil: [cells(TX, TY - 2, [...PEN, [0, 6]]), cells(TX + 2, TY - 2, [...PEN, [-1, 6], [0, 6]])],
  quote: [cells(TX, TY, [[0, 0], [1, 0], [0, 1], [1, 1], [1, 2]]), cells(TX, TY, [[0, 0], [1, 0], [0, 1], [1, 1], [1, 2], [3, 0], [4, 0], [3, 1], [4, 1], [4, 2]])],
  check: [cells(TX, TY, [[0, 2], [1, 3]]), cells(TX, TY, TICK)],
};

export const botTool = (t: Tool): BotTool | "none" =>
  t === "globe" ? "globe" : t === "magnifier" || t === "link" ? "search" : t === "pencil" ? "pencil" : t === "quote" ? "quote" : t === "check" ? "check" : "none";

export function Robot() {
  return (
    <svg className="rp-bot" viewBox="1 -1 36 22" data-tool="none" data-v="0" aria-hidden="true">
      <g className="rb">
        <path d="M5 7h14v2H5zm0 12h14v2H5zM3 9h2v10H3zm16 0h2v10h-2zM1 13h2v2H1zm20 0h2v2h-2zM11 5h2v2h-2zM7 3h4v2H7z" />
        <path className="lit" d="M7 3h4v2H7z" />
        <path className="eo" d="M8 12h2v4H8zm6 0h2v4h-2z" />
        <path className="ec" d="M8 14h2v2H8zm6 0h2v2h-2z" />
      </g>
      <g className="tb">
        {(Object.keys(TOOLS) as BotTool[]).map((k) => (
          <g key={k} className={`tool t-${k}`}>
            {TOOLS[k].map((d, i) => (
              <g key={i} className={`v${i}`}>
                <path d={d} />
              </g>
            ))}
          </g>
        ))}
        <g className="tool t-done">
          <g>
            <path d={cells(TX, TY, TICK)} />
          </g>
        </g>
      </g>
    </svg>
  );
}

// ---- Motion, driven by the shared clock.

const HOP = [0, -1, -2, -2, -1, 0, 0, 0, 0, 0]; // a happy hop, then a rest (1.25 s loop)
export const BIG = [-1, -2, -3, -3, -2, -1, 0]; // one of its rows completed
export const DOUBLE = [-1, -2, -3, -2, -1, 0, 0, -1, -2, -1, 0]; // the agent finished
export const DROP = [-4, -3, -2, -1, 0, -1, 0]; // the drawer first appears
const SWEEP = [0, 1, 2, 2, 1, 0]; // magnifier, in units

export type BotState = {
  svg: SVGSVGElement;
  rb: SVGGElement;
  tb: SVGGElement;
  /** Puts the crew out of phase. */
  offset: number;
  live: boolean;
  toolWant: BotTool | "none";
  /** A one-off move to play from the next frame. */
  request: number[] | null;
  ev: { seq: number[]; start: number } | null;
  prevY: number | null;
  t: string;
  tt: string;
};

export function bindBot(svg: SVGSVGElement, offset: number): BotState {
  return { svg, rb: svg.querySelector(".rb")!, tb: svg.querySelector(".tb")!, offset, live: false, toolWant: "none", request: null, ev: null, prevY: null, t: "", tt: "" };
}

/** One frame. Whole-unit moves only; only attributes that changed are written. */
export function botFrame(b: BotState, f: number, calm: boolean): void {
  const k = f + b.offset;
  if (b.request) {
    if (!calm && (!b.ev || b.request === DOUBLE || b.request === DROP)) b.ev = { seq: b.request, start: f };
    b.request = null;
  }
  let y = 0;
  if (b.ev && f - b.ev.start < b.ev.seq.length) y = b.ev.seq[f - b.ev.start];
  else {
    b.ev = null;
    if (b.live && !calm) y = HOP[k % HOP.length];
  }
  // The tool follows one frame later, so it feels held.
  const ty = b.prevY === null ? y : b.prevY;
  b.prevY = y;
  const d = b.svg.dataset;
  if (d.tool !== b.toolWant) d.tool = b.toolWant; // tool swaps on a frame boundary
  const tool = b.toolWant;
  let v = 0;
  let x = 0;
  if (b.live && !calm) {
    if (tool === "globe") v = Math.floor(k / 2) % 3;
    else if (tool === "pencil") v = Math.floor(k / 2) % 2;
    else if (tool === "check" || tool === "quote") v = Math.floor(k / 4) % 2;
    else if (tool === "search") x = SWEEP[k % SWEEP.length];
  } else if (tool === "check" || tool === "quote") v = 1;
  const vs = String(v);
  if (d.v !== vs) d.v = vs;
  const t = `translate(0 ${y})`;
  if (b.t !== t) {
    b.t = t;
    b.rb.setAttribute("transform", t);
  }
  const tt = `translate(${x} ${ty})`;
  if (b.tt !== tt) {
    b.tt = tt;
    b.tb.setAttribute("transform", tt);
  }
  b.svg.classList.toggle("lit-on", y < 0);
  b.svg.classList.toggle("blink", b.live && !calm && k % 24 === 23);
}
