/**
 * The gold star on a guide whose main steps our agent followed and got an OAuth app with (mainMethodWorked).
 * Hovering the star, or focusing its card, shows the criteria (Aryan, 14 December 2026).
 */
export const STAR_TEXT = "Our agent followed this guide’s main steps in a real browser and got a working OAuth app for the main API.";

/** The criteria in one sentence (chosen by Aryan, 14 December 2026): the rule of mainMethodWorked in lib/guide/agent-friendly.ts. */
function Criteria() {
  return (
    <span className="star-tip" aria-hidden="true">
      {STAR_TEXT}
    </span>
  );
}

export function GoldStar({ className }: { className?: string }) {
  return (
    <span className={`gold-star ${className ?? ""}`} aria-label={STAR_TEXT} role="img">
      <svg width="100%" height="100%" viewBox="0 0 24 24" aria-hidden="true">
        <path
          d="M12 2.6l2.85 5.78 6.38.93-4.62 4.5 1.09 6.35L12 17.16l-5.7 3 1.09-6.35-4.62-4.5 6.38-.93z"
          fill="currentColor"
          stroke="rgba(0,0,0,0.35)"
          strokeWidth="0.8"
          strokeLinejoin="round"
        />
      </svg>
      <Criteria />
    </span>
  );
}
