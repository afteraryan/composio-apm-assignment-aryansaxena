import type { Claim } from "@/lib/guide/schema";
import { DISPLAY_TEXT, displayLabel, displayText, type DisplayLabel } from "@/lib/guide/display-label";

/**
 * Pass `claim` to show what was proved for that claim (label plus second check). Pass `label` alone for
 * the generic text, for example in a key or in counts.
 */
export default function EvidenceTag({ label, count, claim }: { label?: DisplayLabel; count?: number; claim?: Pick<Claim, "evidence" | "check" | "correctionKind"> }) {
  const kind: DisplayLabel = claim ? displayLabel(claim) : label!;
  return (
    <span className={`tag tag-${kind}`}>
      {count !== undefined ? `${count} ` : ""}
      {claim ? displayText(claim) : DISPLAY_TEXT[kind]}
    </span>
  );
}
