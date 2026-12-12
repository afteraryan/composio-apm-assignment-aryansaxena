/**
 * Well-known apps in rough order of how often developers integrate them, hand ranked. Used only to order
 * known (not yet researched) apps that match a search equally well, so typing "Google" shows Calendar,
 * Drive and Sheets before Keep and Ads. Keys are Composio toolkit slugs from data/known-apps.json.
 * Apps not listed keep the old order (shorter name first) after every listed app.
 */
// Same rule as norm() in suggest.ts, kept local so the two files do not import each other.
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

const POPULAR_SLUGS = [
  "GMAIL",
  "GOOGLECALENDAR",
  "GOOGLEDRIVE",
  "GOOGLESHEETS",
  "SLACK",
  "NOTION",
  "GITHUB",
  "GOOGLEDOCS",
  "OUTLOOK",
  "SALESFORCE",
  "HUBSPOT",
  "MICROSOFT_TEAMS",
  "JIRA",
  "LINEAR",
  "ONE_DRIVE",
  "AIRTABLE",
  "ASANA",
  "TRELLO",
  "ZOOM",
  "STRIPE",
  "SHOPIFY",
  "DISCORD",
  "DROPBOX",
  "FIGMA",
  "CONFLUENCE",
  "INTERCOM",
  "ZENDESK",
  "CALENDLY",
  "GOOGLEMEET",
  "GOOGLESLIDES",
  "GOOGLEFORMS",
  "YOUTUBE",
  "LINKEDIN",
  "TWITTER",
  "FACEBOOK",
  "INSTAGRAM",
  "WHATSAPP",
  "GITLAB",
  "BITBUCKET",
  "CLICKUP",
  "MONDAY",
  "MAILCHIMP",
  "QUICKBOOKS",
  "XERO",
  "BOX",
  "TWILIO",
  "TYPEFORM",
  "WEBFLOW",
  "CANVA",
  "GOOGLECONTACTS",
  "GOOGLETASKS",
  "GOOGLE_ANALYTICS",
];

const POSITION = new Map(POPULAR_SLUGS.map((s, i) => [norm(s), i]));

/** Place in the popularity list (0 is most popular), or Infinity for apps not on it. */
export function popularity(slug: string): number {
  return POSITION.get(norm(slug)) ?? Infinity;
}
