/**
 * The one agent button at the top of a guide page (Aryan, 12 December 2026): the main part copies the AI agent prompt,
 * the arrow opens a menu with the same prompt, the agent view copied as Markdown, and the agent view opened as a file.
 * The agent view's text and address belong to lib/guide/agent-view.ts; this file only names where each item points.
 */
export type AgentMenuItem =
  | { id: "prompt"; label: string; hint: string; copyFrom: string }
  | { id: "page"; label: string; hint: string; copyFrom: string }
  | { id: "view"; label: string; hint: string; href: string };

export const PROMPT_LABEL = "Copy AI agent prompt";

export function agentMenuItems(slug: string): AgentMenuItem[] {
  const s = encodeURIComponent(slug);
  return [
    { id: "prompt", label: PROMPT_LABEL, hint: "Claude Code, Codex, Cursor, or any coding agent. It links to this guide.", copyFrom: `/api/guides/${s}?format=prompt` },
    { id: "page", label: "Copy page as Markdown", hint: "The whole guide as plain text", copyFrom: `/guides/${s}.md` },
    { id: "view", label: "View as Markdown", hint: "Open the plain text file agents read", href: `/guides/${s}.md` },
  ];
}

/** Which menu item has focus after a key press, or null when the key does not move focus. Wraps at both ends. */
export function nextFocus(current: number, count: number, key: string): number | null {
  if (count <= 0) return null;
  if (key === "ArrowDown") return (current + 1 + count) % count;
  if (key === "ArrowUp") return (current - 1 + count) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return null;
}
