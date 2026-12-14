/**
 * Private values in the walkthrough's browser: what counts as private, how it is blurred on the page, and how it is
 * hidden from the text the agent reads and from everything stored (Aryan, 12 December 2026).
 *
 * Private: client IDs and secrets, tokens and keys, long random codes, passwords, email addresses, user names and the
 * account name, and one-time codes. The value beside a label that names one of these is private whatever it looks like.
 *
 * BLUR_SCRIPT runs inside every page and frame from the moment it loads (context.addInitScript), so every frame the
 * browser draws is already blurred: saved screenshots, the recorded video, a live view and the agent's own screenshots.
 * Only the private values are blurred; the rest of the page stays sharp. The blur is shaded dark, so it reads as a blur
 * on white pages too (Aryan, 12 December 2026).
 */

/** An email address. Addresses at placeholder domains (example.com and the like) are not private. */
const EMAIL_SRC = String.raw`[A-Za-z0-9._%+\-]+@(?!(?:example|company|domain|email|yourcompany|acme)\.)[A-Za-z0-9\-]+(?:\.[A-Za-z0-9\-]+)*\.[A-Za-z]{2,}`;
/** A long random code: 20 or more letters, digits, "-" or "_" in one run, with at least one letter and one digit. */
const LONG_SRC = String.raw`(?<![A-Za-z0-9_\-])(?=[A-Za-z0-9_\-]*[0-9])(?=[A-Za-z0-9_\-]*[A-Za-z])[A-Za-z0-9_\-]{20,}(?![A-Za-z0-9_\-])`;
/**
 * A card number: 13 to 19 digits, in groups split by single spaces or "-". Only a run that passes the card digit check
 * (Luhn) and starts with 2 to 6, as every card brand's numbers do, counts. So long IDs and timestamps (which start
 * with 1) stay readable (Aryan, 14 December 2026).
 */
const CARD_SRC = String.raw`(?<![\d\-])[2-6](?:[ \-]?\d){12,18}(?![\d\-])`;
/**
 * A phone number: one that starts with "+" and a country code (at least 8 digits), or a US-style number
 * ("(415) 555-0132", "415-555-0132"). Plain digit runs are not phone numbers by look; a phone field or a phone label
 * marks those (Aryan, 14 December 2026).
 */
const PHONE_SRC = String.raw`(?<![\w+])(?:\+\d{1,3}(?:[ .\-]?\(?\d{1,5}\)?){2,5}|\(\d{3}\) ?\d{3}[ .\-]\d{4}|\d{3}[.\-]\d{3}[.\-]\d{4})(?![\w])`;
/** A short label that names a private value. Matched against the whole label, with an optional colon or star. */
const LABEL_SRC = String.raw`^(?:(?:oauth |app |application |api )?client[ _\-]?(?:id|secret|key)|consumer (?:key|secret)|(?:app|application) (?:key|secret)|(?:api|access|secret|private|signing|app)[ _\-]?(?:keys?|tokens?|secrets?)|(?:access|refresh|bearer|bot|auth|verification|personal access) tokens?|tokens?|secrets?|password|user[ _\-]?name|login|account name|e-?mail(?: address)?|(?:verification|confirmation|one[ \-]time|security|login|2fa|otp) code|otp|passcode|(?:(?:mobile|cell|work|home) )?(?:phone|mobile)(?: number| no\.?)?|telephone(?: number)?|(?:credit |debit )?card(?: number| no\.?)?|(?:credit|debit) card|cvc|cvv|cvc2|cvv2|card (?:security code|verification code|code)|expiry(?: date)?|expiration(?: date)?|exp\.?(?: date)?|mm ?\/ ?yy|(?:name on card|cardholder(?: name)?|card ?holder(?: name)?))\s*[:*]?\s*$`;
/** A label of the app's client ID: when one is shown with a value, the app was created. */
const CLIENT_ID_SRC = String.raw`^(?:oauth |app |application )?client[ _\-]?(?:id|key)\s*[:*]?\s*$|^consumer key\s*[:*]?\s*$`;
/** Words on buttons that sit beside a private value. They are not the value. */
const ACTION_SRC = String.raw`^(?:show|hide|copy|copied|reveal|edit|regenerate|generate|reset|rotate|create|add|new|delete|remove|learn more|view|sign ?up|sign ?in|log ?in|log ?out|register)\b`;

const EMAIL = new RegExp(EMAIL_SRC, "g");
const LONG = new RegExp(LONG_SRC, "g");
const CARD = new RegExp(CARD_SRC, "g");
const PHONE = new RegExp(PHONE_SRC, "g");

/** The card digit check (Luhn) on the digits of a text. Also used inside the page script, so it is plain JavaScript. */
function luhnOk(s: string): boolean {
  const d = s.replace(/\D/g, "");
  if (d.length < 13 || d.length > 19) return false;
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let n = d.charCodeAt(d.length - 1 - i) - 48;
    if (i % 2 === 1) { n *= 2; if (n > 9) n -= 9; }
    sum += n;
  }
  return sum % 10 === 0;
}

/** A phone number by look has at least 8 digits; fewer is a code, a price or a part of a date. */
function phoneOk(s: string): boolean {
  return s.replace(/\D/g, "").length >= 8;
}

/** A card number or a phone number by look, with their checks. */
function isCardOrPhone(s: string): boolean {
  return (new RegExp(`^${CARD_SRC}$`).test(s) && luhnOk(s)) || (new RegExp(`^${PHONE_SRC}$`).test(s) && phoneOk(s));
}
const LABEL = new RegExp(LABEL_SRC, "i");
const CLIENT_ID = new RegExp(CLIENT_ID_SRC, "i");
const ACTION = new RegExp(ACTION_SRC, "i");
const ID_VALUE = /^[A-Za-z0-9._\-]{8,}$/;
/** Text between a label and its value: only spaces, a colon, "=" or "*". */
const SEPARATOR_ONLY_SRC = String.raw`^[\s:=*]*$`;
/** A value that looks like an ID or a key by itself: 8 or more letters, digits, ".", "_" or "-", with at least one digit. */
const ID_LIKE_SRC = String.raw`^(?=[^\s]*[0-9])[A-Za-z0-9._\-]{8,}$`;
/** A value beside a label has at most this many words; more is a description of the value, which stays readable. */
const MAX_WORDS = 5;

export const HIDDEN = "[hidden]";

/** A label that names a private value. */
export function isPrivateLabel(s: string): boolean {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > 0 && t.length <= 40 && LABEL.test(t);
}

/** A piece of text that is private by its look alone: an email address, a long random code, a card number or a phone number. */
export function looksPrivate(s: string): boolean {
  return new RegExp(EMAIL_SRC).test(s) || new RegExp(LONG_SRC).test(s) || [...s.matchAll(CARD), ...s.matchAll(PHONE)].some((m) => isCardOrPhone(m[0]));
}

export type LabelPair = { label: string; value: string };

/**
 * Label and value pairs in page text: "Label: value" on one line, or a label alone on its line and the value on the
 * next non-empty line (unless that line is a button word or another label, or longer than 120 characters).
 */
export function labelPairsInText(text: string): LabelPair[] {
  const lines = text.split(/\r?\n/);
  const out: LabelPair[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    const same = /^([^:=]{1,40}?)\s*[:=]\s*(\S.*)$/.exec(line);
    if (same && isPrivateLabel(same[1]) && same[2].trim().split(/\s+/).length <= MAX_WORDS) {
      out.push({ label: same[1].trim(), value: same[2].trim() });
      continue;
    }
    if (!isPrivateLabel(line)) continue;
    let j = i + 1;
    while (j < lines.length && !lines[j].trim()) j++;
    const next = (lines[j] ?? "").trim();
    if (next && next.length <= 120 && next.split(/\s+/).length <= MAX_WORDS && !ACTION.test(next) && !isPrivateLabel(next)) out.push({ label: line, value: next });
  }
  return out;
}

/** True when a pair is a client ID label with an ID value: the page shows a created app's client ID. */
export function sawClientId(pairs: LabelPair[]): boolean {
  return pairs.some((p) => CLIENT_ID.test(p.label.replace(/\s+/g, " ").trim()) && ID_VALUE.test(p.value.trim()));
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Replace every private value in a text with [hidden]: the known values (the agent's email address, codes, values the
 * page marked), email addresses, long random codes, and the value beside a private label.
 */
export function hidePrivate(text: string, known: Iterable<string> = []): string {
  let out = text;
  for (const v of [...new Set(known)].filter((k) => k && k.trim().length >= 3).sort((a, b) => b.length - a.length)) out = out.split(v).join(HIDDEN);
  out = out.replace(EMAIL, HIDDEN).replace(LONG, HIDDEN);
  out = out.replace(CARD, (m) => (luhnOk(m) ? HIDDEN : m)).replace(PHONE, (m) => (phoneOk(m) ? HIDDEN : m));
  const values = labelPairsInText(out)
    .map((p) => p.value)
    .filter((v) => v !== HIDDEN);
  for (const v of [...new Set(values)].sort((a, b) => b.length - a.length)) out = out.replace(new RegExp(`(^|[:=\\n]\\s*)${escapeRe(v)}(?=\\s*(?:\\r?\\n|$))`, "gm"), `$1${HIDDEN}`);
  return out;
}

/**
 * hidePrivate on every string inside a stored object (a run record, a transcript message), so the result stays valid
 * JSON. Long strings without spaces (pictures as base64 text) are kept as they are: pictures are blurred already.
 */
export function hidePrivateDeep<T>(value: T, known: Iterable<string>): T {
  const list = [...known];
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return v.length > 1000 && !/\s/.test(v) ? v : hidePrivate(v, list);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(value) as T;
}

/**
 * Runs in every page and frame before the page's own scripts. Marks private values as they appear and blurs only
 * them: inputs and the value beside a private label get a blur filter; email addresses, long codes and known values
 * inside text get a small blurred box drawn over exactly their characters, kept in place on every frame.
 * window.__agentBlur lets code add known values, and read back the private values and label pairs on the page.
 */
export const BLUR_SCRIPT = (known: string[]) => `(() => {
  if (window.__agentBlur) return;
  const known = new Set(${JSON.stringify(known)});
  const EMAIL = ${JSON.stringify(EMAIL_SRC)}, LONG = ${JSON.stringify(LONG_SRC)}, CARD = ${JSON.stringify(CARD_SRC)}, PHONE = ${JSON.stringify(PHONE_SRC)};
  // The card digit check (Luhn) and the phone digit count, as in luhnOk and phoneOk above.
  const luhnOk = (s) => { const d = s.replace(/\\D/g, ""); if (d.length < 13 || d.length > 19) return false; let sum = 0; for (let i = 0; i < d.length; i++) { let n = d.charCodeAt(d.length - 1 - i) - 48; if (i % 2 === 1) { n *= 2; if (n > 9) n -= 9; } sum += n; } return sum % 10 === 0; };
  const phoneOk = (s) => s.replace(/\\D/g, "").length >= 8;
  const LABEL = new RegExp(${JSON.stringify(LABEL_SRC)}, "i");
  const ACTION = new RegExp(${JSON.stringify(ACTION_SRC)}, "i");
  const FIELD_NAME = /e-?mail|user[_-]?name|^user$|login|otp|passcode|one-time-code|token|secret|api[_-]?key|client[_-]?(?:id|secret)|phone|mobile|\\btel\\b|cc-?(?:number|csc|exp|name)|card[_-]?(?:number|no|holder)|cardnumber|cvc|cvv|\\bcsc\\b/i;
  const BLUR = "blur(6px) brightness(0.72)";
  const MAX_WORDS = ${MAX_WORDS};
  const SEPARATOR_ONLY = new RegExp(${JSON.stringify(SEPARATOR_ONLY_SRC)});
  const ID_LIKE = new RegExp(${JSON.stringify(ID_LIKE_SRC)});
  const ranges = new Map();
  const pairs = new Map();
  const isLabel = (s) => { const t = (s || "").replace(/\\s+/g, " ").trim(); return t.length > 0 && t.length <= 40 && LABEL.test(t); };
  const blurEl = (el) => { if (el.getAttribute("data-agent-private") === null) el.setAttribute("data-agent-private", ""); if (el.style.getPropertyValue("filter") !== BLUR) el.style.setProperty("filter", BLUR, "important"); if (!/^(INPUT|TEXTAREA)$/.test(el.tagName) && !el.style.getPropertyValue("background-color")) { el.style.setProperty("background-color", "rgba(0,0,0,.28)", "important"); el.style.setProperty("border-radius", "4px", "important"); } };
  const skip = (el) => !el || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|TEXTAREA|SELECT|OPTION)$/.test(el.tagName) || el.closest("#__agent_blur,#__agent_pointer");

  const matchesIn = (t) => {
    const out = [];
    for (const k of known) { if (k.length < 3) continue; let i = t.indexOf(k); while (i >= 0) { out.push([i, i + k.length]); i = t.indexOf(k, i + k.length); } }
    for (const src of [EMAIL, LONG]) for (const m of t.matchAll(new RegExp(src, "g"))) out.push([m.index, m.index + m[0].length]);
    for (const m of t.matchAll(new RegExp(CARD, "g"))) if (luhnOk(m[0])) out.push([m.index, m.index + m[0].length]);
    for (const m of t.matchAll(new RegExp(PHONE, "g"))) if (phoneOk(m[0])) out.push([m.index, m.index + m[0].length]);
    return out;
  };
  const scanText = (node) => {
    ranges.delete(node);
    const t = node.data;
    if (!t || t.length < 3 || skip(node.parentElement)) return;
    const found = matchesIn(t);
    if (!found.length) return;
    ranges.set(node, found.map(([a, b]) => { const r = document.createRange(); r.setStart(node, a); r.setEnd(node, b); return r; }));
  };
  const labelOfInput = (el) => {
    const byFor = el.id && el.ownerDocument.querySelector('label[for="' + CSS.escape(el.id) + '"]');
    return ((byFor && byFor.innerText) || el.getAttribute("aria-label") || el.closest("label")?.innerText || el.placeholder || "").replace(/\\s+/g, " ").trim();
  };
  const checkInput = (el) => {
    if (!el || !/^(INPUT|TEXTAREA)$/.test(el.tagName)) return;
    const type = (el.getAttribute("type") || "").toLowerCase();
    if (/^(hidden|submit|button|checkbox|radio|file|image|reset|range|color)$/.test(type)) return;
    const label = labelOfInput(el);
    const value = el.value || "";
    const named = FIELD_NAME.test([el.name, el.id, el.getAttribute("autocomplete")].join(" ")) || /password|new-password|current-password|username|email|one-time-code|\\btel|cc-/.test((el.getAttribute("autocomplete") || "").toLowerCase());
    if (type === "password" || type === "email" || type === "tel" || named || isLabel(label) || (value && matchesIn(value).length)) blurEl(el);
    if (value && isLabel(label)) pairs.set(el, { label, value });
  };
  // The text between two siblings: words there mean the second one is not the first one's value.
  const textBetween = (a, b) => { let t = ""; for (let n = a.nextSibling; n && n !== b; n = n.nextSibling) t += n.textContent || ""; return t; };
  const valueBeside = (labelEl) => {
    // A label that holds its own field, or names it with "for", belongs to that field only.
    const own = labelEl.closest("label");
    const field = own && (own.querySelector("input,textarea") || (own.htmlFor && own.ownerDocument.getElementById(own.htmlFor)));
    if (field) return field;
    let cur = labelEl;
    const text = labelEl.textContent.trim();
    for (let up = 0; up < 3 && cur; up++) {
      let sib = cur.nextElementSibling;
      while (sib && !(sib.textContent || "").trim() && !sib.querySelector("input,textarea")) sib = sib.nextElementSibling;
      if (sib) {
        if (sib.tagName === "LABEL") return null;
        // Beside the label means nothing but spaces, a colon, "=" or "*" between them, as for page text
        // (labelPairsInText). With words between (a sentence in documentation: "client_id is your app's ID. scope is a
        // list..."), the element is the value only when it looks like an ID itself (Discord, 13 December 2026).
        if (SEPARATOR_ONLY.test(textBetween(cur, sib))) return sib;
        return ID_LIKE.test((sib.innerText || sib.textContent || "").trim()) ? sib : null;
      }
      const parent = cur.parentElement;
      if (!parent || parent.textContent.trim() !== text) return null;
      cur = parent;
    }
    return null;
  };
  const checkLabel = (node) => {
    const el = node.parentElement;
    // A link, button or menu item that names a private thing leads to a page; it is not a label beside a value.
    if (skip(el) || !isLabel(node.data) || el.closest("a,button,nav,[role=button],[role=link],[role=tab],[role=menuitem]")) return;
    const v = valueBeside(el);
    if (!v || /^(BUTTON|A)$/.test(v.tagName) || v.getAttribute("role") === "button") return;
    if (!/^(INPUT|TEXTAREA)$/.test(v.tagName) && v.querySelector("a,button,[role=button],[role=link]")) return;
    const input = /^(INPUT|TEXTAREA)$/.test(v.tagName) ? v : v.querySelector("input,textarea");
    if (input) { blurEl(input); if (input.value) pairs.set(input, { label: node.data.trim(), value: input.value }); return; }
    const vt = (v.innerText || v.textContent || "").trim();
    // More than a few words is a description of the value, not the value.
    if (!vt || vt.length > 300 || vt.split(/\\s+/).length > MAX_WORDS || isLabel(vt) || ACTION.test(vt)) return;
    blurEl(v);
    pairs.set(v, { label: node.data.trim(), value: vt });
  };
  const scan = (root) => {
    if (!root) return;
    if (root.nodeType === 3) { scanText(root); checkLabel(root); return; }
    if (root.nodeType !== 1 && root.nodeType !== 9 && root.nodeType !== 11) return;
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) { scanText(walk.currentNode); checkLabel(walk.currentNode); }
    if (root.querySelectorAll) for (const el of root.querySelectorAll("input,textarea")) checkInput(el);
    if (root.nodeType === 1 && /^(INPUT|TEXTAREA)$/.test(root.tagName)) checkInput(root);
  };
  const shadowRoots = (root, out = []) => { for (const el of root.querySelectorAll("*")) if (el.shadowRoot) { out.push(el.shadowRoot); shadowRoots(el.shadowRoot, out); } return out; };
  const full = () => { scan(document); for (const r of shadowRoots(document)) scan(r); };

  // The layer of blurred boxes, drawn over private text. It never takes clicks.
  let layer = null;
  const boxes = [];
  /** True when a pop-up window (a dialog), not containing the text, is on top at this point. Pop-up windows are opaque. */
  const DIALOG = "[role=dialog],[role=alertdialog],dialog,[aria-modal=true]";
  const coveredByDialog = (el, x, y) => {
    const top = el && document.elementFromPoint(x, y);
    if (!top || top === el || el.contains(top) || top.contains(el)) return false;
    const d = top.closest(DIALOG);
    return !!d && !d.contains(el);
  };
  /** The visible part of the screen for a text: the window, cut by every container that hides what overflows it. */
  const clipOf = (node) => {
    let c = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
    for (let el = node.parentElement; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
      const s = getComputedStyle(el);
      if (s.overflowX === "visible" && s.overflowY === "visible") continue;
      const b = el.getBoundingClientRect();
      c = { left: Math.max(c.left, b.left), top: Math.max(c.top, b.top), right: Math.min(c.right, b.right), bottom: Math.min(c.bottom, b.bottom) };
    }
    return c;
  };
  const draw = () => {
    if (!layer) { layer = document.createElement("div"); layer.id = "__agent_blur"; layer.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:2147483646;contain:strict"; }
    if (layer.parentNode !== document.documentElement && document.documentElement) document.documentElement.appendChild(layer);
    let n = 0;
    for (const [node, rs] of ranges) {
      if (!node.isConnected) { ranges.delete(node); continue; }
      const clip = clipOf(node);
      const host = node.parentElement;
      for (const r of rs) for (const rect of r.getClientRects()) {
        // The box covers the text with a small margin, cut to what its scrolling containers let show.
        const left = Math.max(rect.left - 2, clip.left), top = Math.max(rect.top - 2, clip.top);
        const right = Math.min(rect.right + 2, clip.right), bottom = Math.min(rect.bottom + 2, clip.bottom);
        if (right - left < 1 || bottom - top < 1) continue;
        // Text behind an open pop-up window cannot be seen, so its box would only cover the window's own text.
        if (coveredByDialog(host, (left + right) / 2, (top + bottom) / 2)) continue;
        let b = boxes[n];
        if (!b) { b = document.createElement("div"); b.style.cssText = "position:fixed;pointer-events:none;backdrop-filter:blur(7px);-webkit-backdrop-filter:blur(7px);background:rgba(30,30,30,.32);border-radius:4px"; boxes.push(b); }
        if (b.parentNode !== layer) layer.appendChild(b);
        b.style.left = left + "px"; b.style.top = top + "px"; b.style.width = right - left + "px"; b.style.height = bottom - top + "px";
        n++;
      }
    }
    for (let i = n; i < boxes.length; i++) boxes[i].remove();
    for (const [el] of pairs) if (!el.isConnected) pairs.delete(el);
  };
  const frame = () => { draw(); requestAnimationFrame(frame); };

  new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === "characterData") { scanText(r.target); const p = r.target.parentElement?.parentElement; if (p) scan(p); continue; }
      for (const n of r.addedNodes) { scan(n); if (n.parentElement?.parentElement) scan(n.parentElement.parentElement); }
    }
    draw();
  }).observe(document, { subtree: true, childList: true, characterData: true });
  for (const ev of ["input", "change", "focusin"]) document.addEventListener(ev, (e) => { const t = e.composedPath ? e.composedPath()[0] : e.target; checkInput(t); }, true);
  setInterval(full, 700);
  if (document.readyState !== "loading") full(); else document.addEventListener("DOMContentLoaded", full);
  requestAnimationFrame(frame);

  Object.defineProperty(window, "__agentBlur", { value: {
    add: (list) => { for (const v of list) if (v && v.length >= 3) known.add(v); full(); draw(); },
    values: () => { full(); const out = new Set(); for (const rs of ranges.values()) for (const r of rs) out.add(r.toString()); for (const [, p] of pairs) out.add(p.value); for (const el of document.querySelectorAll("[data-agent-private]")) out.add(el.value || el.innerText || ""); return [...out].filter((v) => v && v.trim().length >= 3); },
    pairs: () => { full(); return [...pairs.values()]; },
  } });
})()`;
