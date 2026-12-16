import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot } from "react-dom/client"; import { act, createElement } from "react";
import { readFileSync } from "node:fs";
import { fromHotelPhotos, groupPhotos, googlePanoLink } from "../src/utils/stayMedia";
import { clearMediaCache } from "../src/utils/mediaClient";

const J = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "content-type": "application/json" } });
let calls: string[] = [];
const flush = async (ms = 60) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
async function mount(props: Record<string, unknown>) {
  const { default: Btn } = await import("../src/components/StayMedia"); (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host); await act(async () => { root.render(createElement(Btn, props as never)); }); return { host, root, unmount: async () => { await act(async () => root.unmount()); host.remove(); } };
}
const photos = [
  { url: "https://photos.hotelbeds.com/giata/xl/a.jpg", fallbacks: ["https://photos.hotelbeds.com/giata/bigger/a.jpg"], room_code: "HAB", group: "room", order: 1 },
  { url: "https://photos.hotelbeds.com/giata/xl/b.jpg", fallbacks: [], room_code: "GEN", group: "exterior", order: 0 },
  { url: "https://photos.hotelbeds.com/giata/xl/c.jpg", fallbacks: [], room_code: "RES", group: "dining", order: 2 },
];
beforeEach(() => { calls = []; clearMediaCache(); });
afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ""; });

describe("photo grouping", () => {
  it("visualOrder 0 first inside each tab; three tabs", () => { const g = groupPhotos(fromHotelPhotos(photos as never)); expect(g.exterior[0].url).toMatch(/b\.jpg/); expect(g.room).toHaveLength(1); expect(g.dining).toHaveLength(1); });
  it("Google Maps street view link needs no key", () => { expect(googlePanoLink(12.9, 77.5)).toBe("https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=12.9,77.5"); });
});
describe("360° & Photos is action-triggered", () => {
  it("renders just a button: ZERO network calls until it is clicked", async () => {
    vi.stubGlobal("fetch", async (u: string) => { calls.push(String(u)); return J({}); }); const m = await mount({ name: "Hotel Test", city: "Goa", lat: 15.5, lng: 73.8, photos }); await flush();
    expect(m.host.querySelector("[data-testid='stay-360-btn']")).toBeTruthy(); expect(m.host.textContent).toMatch(/360° & Photos/); expect(calls).toHaveLength(0); expect(document.querySelector("[data-testid='stay-media']")).toBeNull(); await m.unmount();
  });
  it("click -> exactly one Mapillary call; no real 360° => clean photo gallery with Room / Exterior / Dining tabs, Google Maps link, credits, no stitched sphere", async () => {
    vi.stubGlobal("fetch", async (u: string) => { calls.push(String(u)); return u.includes("action=street") ? J({ lat: 15.5, lng: 73.8, pano: null, street: null, source: "none", attribution: "", note: "" }) : J({}, 404); });
    const m = await mount({ name: "Hotel Test", city: "Goa", lat: 15.5, lng: 73.8, photos }); await act(async () => { (m.host.querySelector("[data-testid='stay-360-btn']") as HTMLElement).click(); }); await flush(120);
    expect(calls.filter((c) => c.includes("action=street"))).toHaveLength(1); expect(calls.some((c) => /media\/360-and-photos/.test(c))).toBe(false); // the hotel already has photos: no extra lookup
    const d = document.querySelector("[data-testid='stay-media']")!; expect(d).toBeTruthy(); expect(d.querySelector("[data-testid='stay-pano']")).toBeNull(); expect(d.textContent).toMatch(/No real 360° capture here/);
    expect(["tab-room", "tab-exterior", "tab-dining"].every((t) => d.querySelector(`[data-testid='${t}']`))).toBe(true); expect(d.querySelector("[data-testid='stay-gallery'] img")!.getAttribute("src")).toMatch(/b\.jpg/);
    expect(d.querySelector("[data-testid='gmaps-pano']")!.getAttribute("href")).toMatch(/map_action=pano&viewpoint=15.5,73.8/); expect(d.querySelector("[data-testid='map-credits']")!.textContent).toContain("Imagery via Mapillary"); expect(d.querySelector("canvas")).toBeNull();
    await act(async () => { (d.querySelector("[data-testid='tab-dining']") as HTMLElement).click(); }); expect(d.querySelector("[data-testid='stay-gallery'] img")!.getAttribute("src")).toMatch(/c\.jpg/); await m.unmount();
  });
  it("no hotel photos at all: real Wikimedia hotel photos, then real destination photos, labelled honestly", async () => {
    vi.stubGlobal("fetch", async (u: string) => { calls.push(String(u)); if (u.includes("action=street")) return J({ pano: null, street: null, source: "none" }); if (u.includes("hotel=")) return J({ photos: [] }); return J({ city: "Goa", panoramas: [], photos: [{ url: "https://upload.wikimedia.org/g1.jpg", title: "Goa beach", source: "wikimedia" }, { url: "https://images.unsplash.com/x", title: "stock", source: "catalog" }], hotel_photos: [], sources: {}, note: "" }); });
    const m = await mount({ name: "Zxq Residency", city: "Goa", lat: 15.5, lng: 73.8, photos: [] }); await act(async () => { (m.host.querySelector("[data-testid='stay-360-btn']") as HTMLElement).click(); }); await flush(150);
    const d = document.querySelector("[data-testid='stay-media']")!; expect(d.querySelector("[data-testid='stay-gallery'] img")!.getAttribute("src")).toBe("https://upload.wikimedia.org/g1.jpg"); expect(d.querySelector("[data-testid='stay-src-note']")!.textContent).toMatch(/photos of the destination/); await m.unmount();
  });
  it("Hotelbeds image errors walk xl -> bigger -> standard before giving up", async () => {
    vi.stubGlobal("fetch", async (u: string) => (u.includes("action=street") ? J({ pano: null, street: null, source: "none" }) : J({}, 404)));
    const m = await mount({ name: "Hotel Test", city: "Goa", lat: 15.5, lng: 73.8, photos: [{ url: "https://photos.hotelbeds.com/giata/xl/z.jpg", fallbacks: ["https://photos.hotelbeds.com/giata/bigger/z.jpg", "https://photos.hotelbeds.com/giata/z.jpg"], room_code: "GEN", group: "exterior", order: 0 }] });
    await act(async () => { (m.host.querySelector("[data-testid='stay-360-btn']") as HTMLElement).click(); }); await flush(100); const img = () => document.querySelector("[data-testid='stay-gallery'] img") as HTMLImageElement;
    expect(img().src).toMatch(/giata\/xl\/z/); await act(async () => { img().dispatchEvent(new Event("error")); }); expect(img().src).toMatch(/giata\/bigger\/z/); await act(async () => { img().dispatchEvent(new Event("error")); }); expect(img().src).toMatch(/giata\/z\.jpg$/); await act(async () => { img().dispatchEvent(new Event("error")); }); expect(document.querySelector("[data-testid='img-fallback']")).toBeTruthy(); await m.unmount();
  });
});
describe("quota rules are visible in the source", () => {
  const app = readFileSync("src/App.tsx", "utf8");
  it("home screen code never calls the quota-capped endpoints; the trial pill replaces the red banner; the grid is 1/2/4 columns", () => {
    expect(app).not.toMatch(/Live hotel search failed/); expect(app).toContain("Curated trial rates · Exact rate confirmed before payment"); expect(app).toContain("grid-cols-2 items-stretch gap-2.5 px-3 pb-3 pt-3 sm:gap-4 sm:px-4 lg:grid-cols-4");
    expect(app).not.toMatch(/api\.street\(|api\.eta\(|api\.order\(/); // those are only used inside click-triggered components
    expect(readFileSync("src/components/StayMedia.tsx", "utf8")).toContain("api.street(");
    expect(readFileSync("src/utils/filmSources.ts", "utf8")).toContain("api.street(");
  });
  it("attribution string is exact", () => { expect(readFileSync("src/components/MapCredits.tsx", "utf8")).toContain("©️ OpenStreetMap contributors · Powered by Geoapify · Traffic by TomTom · Imagery via Mapillary"); });
});
