/**
 * Composio's own ways to get help. The same for every guide, so they live here and not in the writer's answer.
 * Checked by hand on 2026-12-12 against the pages named in `source`.
 */
export type HelpContact = {
  /** What kind of channel this is, shown as a small label. */
  kind: string;
  /** The link text. */
  name: string;
  url: string;
  /** Which problem to bring here. */
  useFor: string;
  /** The page where the company itself names this channel. */
  source: string;
};

export const COMPOSIO_CONTACTS: HelpContact[] = [
  {
    kind: "Email",
    name: "support@composio.dev",
    url: "mailto:support@composio.dev",
    useFor: "Problems with your Composio account, auth configs or connections that the community could not solve.",
    source: "https://composio.dev/contact",
  },
  {
    kind: "Community chat",
    name: "Composio Discord",
    url: "https://discord.gg/composio",
    useFor: "Quick questions about setting up an auth config or connecting an account.",
    source: "https://docs.composio.dev",
  },
  {
    kind: "Bug report",
    name: "GitHub issues",
    url: "https://github.com/ComposioHQ/composio/issues",
    useFor: "A Composio SDK or tool that behaves wrongly, with the steps to reproduce it.",
    source: "https://github.com/ComposioHQ/composio",
  },
  {
    kind: "Error list",
    name: "Composio error reference",
    url: "https://docs.composio.dev/reference/errors",
    useFor: "Looking up an error code that Composio returns.",
    source: "https://docs.composio.dev/reference/errors",
  },
  {
    kind: "Status page",
    name: "Composio status",
    url: "https://status.composio.dev",
    useFor: "Checking whether Composio itself is down before you debug your own setup.",
    source: "https://status.composio.dev",
  },
];

/** A guide's stored provider contacts as the page shows them: the source is the page the claim's quote is from. Null for guides made before contacts were collected. */
export function providerHelpContacts(contacts: { kind: string; name: string; url: string; useFor: string; claim: { sourceUrl: string | null } }[] | undefined): HelpContact[] | null {
  return contacts ? contacts.map((c) => ({ kind: c.kind, name: c.name, url: c.url, useFor: c.useFor, source: c.claim.sourceUrl ?? c.url })) : null;
}
