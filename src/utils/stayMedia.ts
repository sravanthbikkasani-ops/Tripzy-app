import type { HotelPhoto } from "../shared/types/tripPlan";

/** Real photos only, grouped into the three gallery tabs. No picture is ever warped, stitched or stretched. */
export type PhotoGroup = "room" | "exterior" | "dining";
export const GROUP_LABEL: Record<PhotoGroup, string> = { room: "Room", exterior: "Exterior & Lobby", dining: "Dining" };
export interface GalleryPhoto { url: string; fallbacks: string[]; caption?: string; group: PhotoGroup; order: number }
const guessGroup = (text: string): PhotoGroup => (/\b(room|suite|bedroom|bed|bath)/i.test(text) ? "room" : /\b(restaurant|dining|breakfast|buffet|bar|cafe|food|kitchen)/i.test(text) ? "dining" : "exterior");

/** Hotelbeds pictures first (visualOrder 0 first, then their own tab), sorted stably. */
export function groupPhotos(photos: GalleryPhoto[]): Record<PhotoGroup, GalleryPhoto[]> {
  const out: Record<PhotoGroup, GalleryPhoto[]> = { room: [], exterior: [], dining: [] };
  [...photos].sort((a, b) => a.order - b.order).forEach((p) => out[p.group].push(p)); return out;
}
export const fromHotelPhotos = (ph: HotelPhoto[] = []): GalleryPhoto[] => ph.filter((p) => /^https:\/\//.test(p?.url || "")).map((p, i) => ({ url: p.url, fallbacks: (p.fallbacks || []).filter((u) => /^https:\/\//.test(u)), caption: p.caption, group: p.group || guessGroup(`${p.caption || ""} ${p.room_code || ""}`), order: Number.isFinite(p.order) ? (p.order as number) : i }));
export const fromUrls = (items: { url: string; title?: string }[], group?: PhotoGroup): GalleryPhoto[] => items.filter((p) => /^https:\/\//.test(p?.url || "")).map((p, i) => ({ url: p.url, fallbacks: [], caption: p.title, group: group || guessGroup(p.title || ""), order: i }));
/** Zero-key link to the exterior in Google Street View. Opens in a new tab; nothing is embedded and no Google key is used. */
export const googlePanoLink = (lat: number, lng: number) => `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lat},${lng}`;
/** Which pictures are shown, in this order: the hotel's own (Hotelbeds / Wikimedia), then real photos of the destination, then clearly-labelled representative photos. */
export type PhotoSource = "hotel" | "destination" | "representative" | "none";
