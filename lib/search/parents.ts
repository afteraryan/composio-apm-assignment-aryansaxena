/**
 * Parent company for products a developer would also look up by the company's name.
 * Kept small on purpose: only products whose name does not already contain the company name
 * ("Google Calendar" is found by typing "Google" anyway) and where the owner is beyond doubt.
 * Slack (Salesforce) and GitHub (Microsoft) are left out: nobody searches them that way.
 */
import { norm, type KnownEntry } from "./suggest";

const PARENTS: Record<string, string[]> = {
  Google: ["Gmail", "YouTube", "Google Contacts", "Google Forms"],
  Microsoft: ["Outlook", "OneDrive", "SharePoint", "SharePoint Graph", "Excel"],
  Atlassian: ["Jira", "Jira Service Management", "Confluence", "Trello", "Bitbucket"],
  Meta: ["Facebook", "Instagram", "WhatsApp"],
};

const BY_PRODUCT = new Map<string, string>(Object.entries(PARENTS).flatMap(([parent, products]) => products.map((p) => [norm(p), parent] as const)));

/** The parent company of a product name, or null. Matches "Gmail" and "gmail" alike. */
export function parentOf(name: string): string | null {
  return BY_PRODUCT.get(norm(name)) ?? null;
}

/** Known apps from the compact name and slug pairs the page sends to the browser. */
export function knownEntries(pairs: [string, string][]): KnownEntry[] {
  return pairs.map(([name, slug]) => ({ name, slug, parent: parentOf(name) }));
}
