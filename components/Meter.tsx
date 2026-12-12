import type { DifficultyLevel } from "@/lib/guide/schema";

const FILLED: Record<DifficultyLevel, number> = { easy: 1, medium: 2, hard: 3, very_hard: 4 };

/** Four small squares, filled up to the difficulty level. Decorative: the level word beside it carries the text. */
export default function Meter({ level }: { level: DifficultyLevel }) {
  return (
    <span className={`meter meter-${level}`} aria-hidden="true">
      {[1, 2, 3, 4].map((i) => (
        <i key={i} className={i <= FILLED[level] ? "on" : undefined} />
      ))}
    </span>
  );
}
