/** Small monochrome icons for the sidebar headings: Pixelarticons (MIT), drawn on a 24px pixel grid. */
const base = { width: 24, height: 24, viewBox: "0 0 24 24", fill: "currentColor", shapeRendering: "crispEdges" as const, "aria-hidden": true, className: "px-icon" };
/** The heading icons are cropped to their painted pixels, so they share a left edge and centre line when stacked. */
const tight = (viewBox: string, name: string) => ({ ...base, viewBox, width: undefined, height: undefined, className: `px-icon px-tight ${name}` });

export const ClockIcon = () => (
  <svg {...tight("2 2 20 20", "px-clock")}>
    <path d="M6 2h12v2H6zM2 6h2v12H2zm18 0h2v12h-2zm-2-2h2v2h-2zM4 4h2v2H4zm2 18h12v-2H6zm12-2h2v-2h-2zM4 20h2v-2H4zm7-14h2v7h-2zm2 7h2v2h-2zm2 2h2v2h-2z" />
  </svg>
);

/** The Difficulty icon: a gauge (thick stepped arc, short needle, square hub) drawn on its own pixel grid, where one
 * cell is one screen pixel. Painted area 15 by 8 cells, shown at exactly 15 by 8 CSS pixels. */
export const DifficultyIcon = () => (
  <svg {...tight("0 0 15 8", "px-difficulty")}>
    <path d="M5 0h1v1h-1zM6 0h1v1h-1zM7 0h1v1h-1zM8 0h1v1h-1zM9 0h1v1h-1zM3 1h1v1h-1zM4 1h1v1h-1zM5 1h1v1h-1zM6 1h1v1h-1zM7 1h1v1h-1zM8 1h1v1h-1zM9 1h1v1h-1zM10 1h1v1h-1zM11 1h1v1h-1zM2 2h1v1h-1zM3 2h1v1h-1zM4 2h1v1h-1zM10 2h1v1h-1zM11 2h1v1h-1zM12 2h1v1h-1zM1 3h1v1h-1zM2 3h1v1h-1zM3 3h1v1h-1zM11 3h1v1h-1zM12 3h1v1h-1zM13 3h1v1h-1zM1 4h1v1h-1zM2 4h1v1h-1zM9 4h1v1h-1zM10 4h1v1h-1zM12 4h1v1h-1zM13 4h1v1h-1zM0 5h1v1h-1zM1 5h1v1h-1zM8 5h1v1h-1zM9 5h1v1h-1zM13 5h1v1h-1zM14 5h1v1h-1zM0 6h1v1h-1zM1 6h1v1h-1zM6 6h1v1h-1zM7 6h1v1h-1zM8 6h1v1h-1zM13 6h1v1h-1zM14 6h1v1h-1zM0 7h1v1h-1zM1 7h1v1h-1zM6 7h1v1h-1zM7 7h1v1h-1zM8 7h1v1h-1zM13 7h1v1h-1zM14 7h1v1h-1z" />
  </svg>
);

export const ReceiptIcon = () => (
  <svg {...base}>
    <path d="M3 2h2v18H3zm16 0h2v18h-2zM5 4h2v2H5zm4 0h2v2H9zM5 20h14v2H5zm8-16h2v2h-2zM7 2h2v2H7zm4 0h2v2h-2zm4 0h2v2h-2zm2 2h2v2h-2zM7 8h10v2H7zm0 4h10v2H7zm0 4h4v2H7z" />
  </svg>
);

export const ChecklistIcon = () => (
  <svg {...base}>
    <path d="M19 4h2v2h-2zm-2 4V6h2v2zm-2 0h2v2h-2zm0 0h-2V6h2zM3 6h8v2H3zm8 10H3v2h8zm7 2v-2h2v-2h-2v2h-2v-2h-2v2h2v2h-2v2h2v-2zm0 0v2h2v-2z" />
  </svg>
);

export const ListIcon = () => (
  <svg {...tight("4 6 16 12", "px-list")}>
    <path d="M6 6H4v2h2zm14 0H8v2h12zM4 11h2v2H4zm16 0H8v2h12zM4 16h2v2H4zm16 0H8v2h12z" />
  </svg>
);

/** The Cost icon: a dollar sign drawn on its own pixel grid (2 units per pixel); painted area 10 by 18. */
export const DollarIcon = () => (
  <svg {...tight("2 0 10 18", "px-dollar")}>
    <path d="M6 0h2v2h-2zM2 2h2v2h-2zM4 2h2v2h-2zM6 2h2v2h-2zM8 2h2v2h-2zM10 2h2v2h-2zM2 4h2v2h-2zM6 4h2v2h-2zM2 6h2v2h-2zM6 6h2v2h-2zM2 8h2v2h-2zM4 8h2v2h-2zM6 8h2v2h-2zM8 8h2v2h-2zM10 8h2v2h-2zM6 10h2v2h-2zM10 10h2v2h-2zM6 12h2v2h-2zM10 12h2v2h-2zM2 14h2v2h-2zM4 14h2v2h-2zM6 14h2v2h-2zM8 14h2v2h-2zM10 14h2v2h-2zM6 16h2v2h-2z" />
  </svg>
);

/** Who does a step: Pixelarticons user (you, human), robot (agent), building (provider), users (customer's admin). */
const PATHS = {
  you: "M9 2h6v2H9zm0 8h6v2H9zm6-6h2v6h-2zM7 4h2v6H7zM4 18h2v4H4zm14 0h2v4h-2zM8 14h8v2H8zm-2 2h2v2H6zm10 0h2v2h-2z",
  agent: "M5 7h14v2H5zm0 12h14v2H5zM3 9h2v10H3zm16 0h2v10h-2zM1 13h2v2H1zm20 0h2v2h-2zM11 5h2v2h-2zM7 3h4v2H7zm1 9h2v4H8zm6 0h2v4h-2z",
  provider: "M5 2h14v2H5zm0 18h14v2H5zM3 4h2v16H3zm16 0h2v16h-2zM7 6h2v2H7zm4 0h2v2h-2zm4 0h2v2h-2zm-8 4h2v2H7zm4 0h2v2h-2zm4 0h2v2h-2zm-8 4h2v2H7zm4 0h2v2h-2zm-1 4h4v2h-4zm5-4h2v2h-2z",
  customer_admin: "M5 2h6v2H5zm10 0h4v2h-4zM5 10h6v2H5zm10 0h4v2h-4zm4-6h2v6h-2zm-8 0h2v6h-2zM3 4h2v6H3zM0 18h2v4H0zm14 0h2v4h-2zm8 0h2v4h-2zM4 14h8v2H4zm12 0h4v2h-4zM2 16h2v2H2zm10 0h2v2h-2zm8 0h2v2h-2z",
} as const;

export function OwnerIcon({ owner }: { owner: string }) {
  const d = PATHS[(owner === "agent_drafts" ? "you" : owner) as keyof typeof PATHS] ?? PATHS.you;
  return (
    <svg className="owner-icon" viewBox="0 0 24 24" fill="currentColor" shapeRendering="crispEdges" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

/** Icons of the walkthrough's methods, in the same pixel style: a browser window, code brackets, and a plain dot in a ring for any other method. */
const METHOD_PATHS: Record<string, string> = {
  browser: "M2 3h20v2H2zm0 16h20v2H2zM2 5h2v14H2zm18 0h2v14h-2zM4 7h16v2H4z",
  create_by_code: "M8 5h2v2H8zM6 7h2v2H6zM4 9h2v2H4zm-2 2h2v2H2zm2 2h2v2H4zm2 2h2v2H6zm2 2h2v2H8zm6-12h2v2h-2zm2 2h2v2h-2zm2 2h2v2h-2zm2 2h2v2h-2zm-2 2h2v2h-2zm-2 2h2v2h-2zm-2 2h2v2h-2z",
  other: "M6 2h12v2H6zM2 6h2v12H2zm18 0h2v12h-2zm-2-2h2v2h-2zM4 4h2v2H4zm2 18h12v-2H6zm12-2h2v-2h-2zM4 20h2v-2H4zm6-10h4v4h-4z",
  sign_up: "M9 2h6v2H9zm0 8h6v2H9zm6-6h2v6h-2zM7 4h2v6H7zM4 18h2v4H4zm14 0h2v4h-2zM8 14h8v2H8zm-2 2h2v2H6zm10 0h2v2h-2z",
};
// Methods are named by the walkthrough (lib/guide/walkthrough.ts PLAYERS); the names map onto the same icons.
METHOD_PATHS["Browser"] = METHOD_PATHS.browser;
METHOD_PATHS["Create by code"] = METHOD_PATHS.create_by_code;
METHOD_PATHS["Sign up"] = METHOD_PATHS.sign_up;

/** Shown at 12 or 24px, so every 2-unit cell lands on whole screen pixels. */
export const MethodIcon = ({ method, size = 12 }: { method: string; size?: 12 | 24 }) => (
  <svg {...base} width={size} height={size} className="px-icon method-icon">
    <path d={METHOD_PATHS[method] ?? METHOD_PATHS.other} />
  </svg>
);
