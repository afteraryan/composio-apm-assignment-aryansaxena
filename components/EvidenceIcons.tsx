import { OwnerIcon } from "./SideIcons";

/**
 * Icons of the evidence pages, drawn to match the pixel icons of the sidebar: 12 by 12 cells, each cell two units of
 * the same 24 unit grid. Shown at 24px or 12px, so every cell lands on whole screen pixels.
 */
const ART = {
  claims: ["..#######...", "..#.....##..", "..#......#..", "..#......#..", "..#.####.#..", "..#......#..", "..#.####.#..", "..#......#..", "..#.##...#..", "..#......#..", "..########..", "............"],
  quote: ["............", ".####..####.", ".####..####.", ".####..####.", ".####..####.", "...##.....#.", "...##....##.", "..##....##..", ".##....##...", "............", "............", "............"],
  web: ["....####....", "..##.##.##..", ".#..#..#..#.", ".#..#..#..#.", "############", "#...#..#...#", "#...#..#...#", "############", ".#..#..#..#.", ".#..#..#..#.", "..##.##.##..", "....####...."],
  missing: ["..########..", ".#........#.", "#..#....#..#", "#...#..#...#", "#....##....#", "#....##....#", "#...#..#...#", "#..#....#..#", ".#........#.", "..########..", "............", "............"],
  unverified: ["............", "...######...", "..##....##..", "..##....##..", "........##..", "......###...", ".....##.....", ".....##.....", "............", ".....##.....", ".....##.....", "............"],
  corrected: [".........##.", "........####", ".......#.###", "......#...#.", ".....#...#..", "....#...#...", "...#...#....", "..#...#.....", ".##..#......", ".#.##.......", ".###........", "............"],
  search: ["...####.....", ".##....##...", ".#......#...", "#........#..", "#........#..", "#........#..", "#........#..", ".#......#...", ".##....###..", "...####..##.", "..........##", "...........#"],
  sentences: ["............", ".##.#######.", "..#.........", "..#.#####...", "............", ".##.#######.", "..#.........", ".##.#####...", "............", ".##.#######.", ".##.........", "............"],
  check: ["............", "...........#", "..........##", ".........##.", "........##..", "#......##...", "##....##....", ".##..##.....", "..####......", "...##.......", "............", "............"],
} as const;

export type EvidenceIconName = keyof typeof ART;

export function EvidenceIcon({ name, size = 24 }: { name: EvidenceIconName; size?: 12 | 24 }) {
  // One path per run of filled cells in a row.
  const d = ART[name].flatMap((row, y) => [...row.matchAll(/#+/g)].map((m) => `M${m.index * 2} ${y * 2}h${m[0].length * 2}v2h-${m[0].length * 2}z`)).join("");
  return (
    <svg className={`ev-icon ev-${name}`} width={size} height={size} viewBox="0 0 24 24" fill="currentColor" shapeRendering="crispEdges" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

/** The robot of the guide pages, with a mark that says what it does in this step. */
export const AgentWith = ({ name }: { name: EvidenceIconName }) => (
  <span className="ev-pair">
    <OwnerIcon owner="agent" />
    <EvidenceIcon name={name} />
  </span>
);

/** The robot with a tick, in green: our walkthrough agent saw this and it matches the guide. Small in tags. */
export const AgentVerifiedIcon = ({ small = false }: { small?: boolean }) => (
  <span className={`ev-pair ev-agent-verified${small ? " ev-pair-small" : ""}`}>
    <OwnerIcon owner="agent" />
    <EvidenceIcon name="check" size={small ? 12 : 24} />
  </span>
);
