/* Real photos for itinerary stops, straight from the browser (free, no key, no Vercel function).
   EXPLORE → Wikipedia summary for the landmark, then a Commons search for it. DINE → the dish named in the stop (not the restaurant), searched on Commons.
   Resolved URLs are cached in memory + localStorage so drag-reordering never re-fetches or flickers. */
import { commonsPhoto } from "./mediaClient";

export type StopKind = "sight" | "food" | "stay" | "transit";

const DISHES: [RegExp, string][] = [
  [/(hyderabadi\s+)?(mutton|chicken|veg|dum)?\s*biryani/i, "Hyderabadi biryani"], [/haleem/i, "Haleem"], [/irani\s+chai|osmania\s+biscuit/i, "Irani chai"], [/masala\s+dosa|dosa/i, "Masala dosa"],
  [/idli/i, "Idli sambar"], [/vada\s*pav/i, "Vada pav"], [/pav\s*bhaji/i, "Pav bhaji"], [/thali/i, "Indian thali"], [/butter\s+chicken/i, "Butter chicken"], [/paneer\s+tikka/i, "Paneer tikka"], [/chole\s+bhature|chhole/i, "Chole bhature"],
  [/kebab|kabab/i, "Seekh kebab"], [/double\s+ka\s+meetha|qubani/i, "Double ka meetha"], [/pani\s+puri|golgappa/i, "Pani puri"], [/filter\s+coffee/i, "Filter coffee"], [/jalebi/i, "Jalebi"], [/appam|stew/i, "Appam"], [/fish\s+curry|meen/i, "Fish curry"], [/momo/i, "Momo"], [/litti\s+chokha/i, "Litti chokha"], [/dal\s+baati/i, "Dal baati"], [/samosa/i, "Samosa"], [/kachori/i, "Kachori"], [/rasgulla/i, "Rasgulla"], [/puri\s+(sabzi|bhaji)/i, "Poori bhaji"],
];
const FOOD_WORD = /lunch|dinner|breakfast|cafe|café|restaurant|thali|food|meal|snack|brunch|eatery|dhaba|biryani|chai|tea\b|coffee|bakery|sweets/i;
/** The dish named in a food stop ("Famous Hyderabadi Mutton Biryani", "Irani Chai and Osmania biscuits"), as a Commons search phrase. null when no known dish appears. */
export function dishOf(text: string): string | null { const t = String(text || ""); for (const [re, q] of DISHES) if (re.test(t)) return q; const m = /\b(?:famous|try|taste|enjoy|signature|special)\s+([A-Z][\w-]*(?:\s+[A-Z][\w-]*){0,3})/.exec(t); return m ? m[1] : null; }
export const isFoodStop = (text: string) => FOOD_WORD.test(String(text || "")) && !/check-?in|check-?out|hotel|resort/i.test(String(text || ""));
const LEAD = /^(visit|explore|see|enjoy|sunset at|sunrise at|morning at|evening at|walk (?:to|around|through)|stroll (?:at|through)|drive to|trek to|boat ride at|lunch at|dinner at|breakfast at|snacks? at)\s+/i;
/** The landmark title for a sight stop: strips verbs, parentheses and trailing detail. */
export const landmarkOf = (name: string) => String(name || "").replace(/\s*\(.*?\)\s*/g, " ").replace(LEAD, "").replace(/\s*[-–—,:|].*$/, "").trim();
/** Stable cache key: the dish for food stops, the landmark otherwise. Two stops with the same key share one photo. */
export function stopQuery(name: string, note = "", kind: StopKind = "sight"): { key: string; kind: "dish" | "landmark"; q: string } | null {
  if (kind === "transit" || kind === "stay") return null; const all = `${name} ${note}`;
  if (kind === "food" || isFoodStop(all)) { const d = dishOf(all); if (d) return { key: `dish:${d.toLowerCase()}`, kind: "dish", q: d }; return null; /* a restaurant name is not a photo subject: category photo instead */ }
  const l = landmarkOf(name); return l.length >= 4 ? { key: `lm:${l.toLowerCase()}`, kind: "landmark", q: l } : null;
}
const BAD = /(\bmap\b|_map|locator|location|seal|logo|flag|emblem|coat_of|symbol|icon|diagram|chart|\.svg|\.gif|\.webm|signature)/i;
const mem = new Map<string, Promise<string | null>>();
const store = (): Storage | null => { try { return typeof localStorage === "undefined" ? null : localStorage; } catch { return null; } };
async function wikiSummary(title: string): Promise<string | null> {
  try {
    const r = await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, "_"))}`, { headers: { Accept: "application/json" } }); if (!r.ok) return null; const d = await r.json();
    if (!d || d.type === "disambiguation" || !(d.thumbnail?.source || d.originalimage?.source)) return null;
    const words = title.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4); const ttl = String(d.title || "").toLowerCase(); if (words.length && !words.some((w) => ttl.includes(w))) return null; /* the article must really be about this place */
    const base = decodeURIComponent(String(d.originalimage?.source || d.thumbnail.source).split("/").pop() || ""); if (BAD.test(base)) return null;
    return d.thumbnail?.source ? String(d.thumbnail.source).replace(/\/\d+px-/, "/640px-") : d.originalimage.source;
  } catch { return null; }
}
/** Resolve one photo URL (cached). Landmark: Wikipedia summary → Commons. Dish: Commons for the exact dish (never the restaurant). null → caller shows its category photo. */
export function resolveStopPhoto(name: string, note = "", kind: StopKind = "sight"): Promise<string | null> {
  const sq = stopQuery(name, note, kind); if (!sq) return Promise.resolve(null);
  const hit = mem.get(sq.key); if (hit) return hit;
  const ls = store(); const ck = `tzsm1_${sq.key}`; try { const c = ls?.getItem(ck); if (c !== null && c !== undefined) { const v = JSON.parse(c); const p0 = Promise.resolve<string | null>(v?.u || null); mem.set(sq.key, p0); return p0; } } catch { /* ignore */ }
  const p = (async () => {
    const u = sq.kind === "landmark" ? (await wikiSummary(sq.q)) ?? (await commonsPhoto(`${sq.q} India`, 640)) : (await commonsPhoto(`${sq.q} food dish`, 640)) ?? (await commonsPhoto(sq.q, 640));
    try { ls?.setItem(ck, JSON.stringify({ u: u || "" })); } catch { /* quota */ } return u;
  })(); mem.set(sq.key, p); return p;
}
/** Does this image tag/title clearly belong to a different place? Used by the film so a Taj Mahal frame never lands on a café stop. */
const MONUMENTS = ["taj mahal", "charminar", "golconda", "red fort", "qutub", "india gate", "gateway of india", "hawa mahal", "amber", "mysore palace", "meenakshi", "konark", "hampi", "lotus temple", "victoria memorial", "howrah"];
export const monumentIn = (text: string): string | null => { const t = String(text || "").toLowerCase(); return MONUMENTS.find((m) => t.includes(m)) || null; };
/** True when `label` (a photo's title/credit) may be shown for `stopText`: it names no landmark, or names the same one. */
export const photoMatchesStop = (label: string, stopText: string): boolean => { const m = monumentIn(label); if (!m) return true; return String(stopText || "").toLowerCase().includes(m); };
