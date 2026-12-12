/**
 * Display names for the few toolkits Composio's list spells oddly (brand and product run together, or a
 * brand's capitals lost). Applied when the known list is loaded, so data/known-apps.json stays a faithful
 * copy of the source. Keys are Composio toolkit slugs.
 */
const DISPLAY_NAMES: Record<string, string> = {
  GOOGLEFORMS: "Google Forms",
  GOOGLECONTACTS: "Google Contacts",
  MICROSOFT_POWER_BI: "Microsoft Power BI",
  LINKEDIN_ADS: "LinkedIn Ads",
  ZOOMINFO: "ZoomInfo",
};

/** The name to show and match for a known toolkit. */
export const displayName = (name: string, slug: string) => DISPLAY_NAMES[slug] ?? name;
