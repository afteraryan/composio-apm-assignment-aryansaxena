/** Adult websites are not supported. Sites that are not on this list are caught by triage (adultContent in lib/agent/triage.ts). */
export const ADULT_MESSAGE = "This looks like adult content, which we do not support.";

/** Distinctive names: also match with something after them ("pornhub-mxz8bodd", "xhamster43.desi", "xvideos api"). */
const PREFIXES = [
  "pornhub", "xhamster", "xvideos", "xnxx", "redtube", "youporn", "spankbang", "eporner", "chaturbate", "stripchat", "onlyfans",
  "brazzers", "bangbros", "livejasmin", "bongacams", "myfreecams", "camsoda", "nhentai", "tnaflix", "drtuber", "youjizz", "hqporner",
  "manyvids", "clips4sale", "iwantclips", "faphouse", "adultfriendfinder",
];
/** Short names: only as a whole word. */
const WORDS = new Set(["porn", "porno", "pornography", "hentai", "xxx", "fansly", "tube8", "cam4", "rule34", "e621"]);
const ADULT_TLD = /\.(?:xxx|porn|adult|sex)(?![a-z0-9.-])/;

/** Whether a typed name, a website address, a guide's slug or a run's id is that of a known adult site. No model. */
export function isAdultName(text: string | null | undefined): boolean {
  if (!text) return false;
  const s = text.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").trim();
  if (ADULT_TLD.test(s)) return true;
  const words = s.split(/[^a-z0-9]+/).filter(Boolean);
  // "x hamster" and "only fans": the text without its spaces.
  return [...words, words.join("")].some((w) => WORDS.has(w) || PREFIXES.some((p) => w.startsWith(p)));
}

/** Other guides to hide, by slug, separated by commas: the server variable HIDDEN_GUIDES. */
const hiddenByHand = () => (process.env.HIDDEN_GUIDES ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);

/** Whether this guide (and its run, video, screenshots and logo) must not be shown to anyone. */
export function isHiddenGuide(slug: string): boolean {
  return isAdultName(slug) || hiddenByHand().includes(slug.toLowerCase());
}
