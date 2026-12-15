// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { matchesHotel, nameTokens, findHotelPhotos } from "../api/_lib/hotelPhotos";
import { resetQuotaCache } from "../api/_lib/quota";
import * as media from "../api/_lib/handlers/media";

const commonsBody = (titles: string[]) => ({ query: { pages: Object.fromEntries(titles.map((t, i) => [String(i), { index: i + 1, title: `File:${t}`, imageinfo: [{ mime: "image/jpeg", width: 2000, height: 1300, thumburl: `https://upload.wikimedia.org/x/${i}.jpg`, url: `https://upload.wikimedia.org/x/${i}.jpg`, descriptionurl: "https://commons.wikimedia.org/wiki/File:x", extmetadata: { LicenseShortName: { value: "CC BY-SA 4.0" }, Artist: { value: "A" } } }] }])) } });
let urls: string[] = [];
const stub = (handler: (u: string) => unknown) => vi.stubGlobal("fetch", async (u: string) => { urls.push(String(u)); const b = handler(String(u)); return new Response(JSON.stringify(b), { status: 200, headers: { "content-type": "application/json" } }); });
beforeEach(() => { urls = []; resetQuotaCache(); }); afterEach(() => vi.unstubAllGlobals());

describe("hotel name matching", () => {
  it("ignores generic words and needs every distinctive word", () => {
    expect(nameTokens("The Taj Mahal Palace Hotel")).toEqual(["taj", "mahal", "palace"]);
    expect(matchesHotel("Taj Mahal Palace", "Taj Mahal Palace Mumbai lobby.jpg")).toBe(true);
    expect(matchesHotel("Taj Mahal Palace", "Taj Mahal Agra sunrise.jpg")).toBe(false);
    expect(matchesHotel("Hotel", "anything.jpg")).toBe(false);
  });
});
describe("findHotelPhotos: smart calls", () => {
  it("one Commons call when enough matching photos are found; unrelated files are dropped; the 2nd request is free (cache)", async () => {
    stub(() => commonsBody(["Leela Palace Bengaluru pool.jpg", "Leela Palace Bengaluru room.jpg", "Leela Palace Bengaluru lobby.jpg", "Random Bengaluru street.jpg", "Bengaluru map.jpg"]));
    const r = await findHotelPhotos("Leela Palace", "Bengaluru"); expect(r.photos).toHaveLength(3); expect(r.source).toBe("wikimedia"); expect(r.calls).toBe(1); expect(urls).toHaveLength(2 - 1 + 0 + 0 || 1);
    const again = await findHotelPhotos("leela palace", "bengaluru"); expect(again.photos).toHaveLength(3); expect(urls).toHaveLength(1);
  });
  it("adds exactly one Wikipedia call when Commons has fewer than 3, and only accepts a matching article", async () => {
    stub((u) => u.includes("commons.wikimedia.org") ? commonsBody(["Leela Palace Bengaluru pool.jpg"]) : { query: { pages: { a: { index: 1, title: "The Leela Palace", thumbnail: { source: "https://upload.wikimedia.org/wikipedia/commons/thumb/a/leela.jpg" } }, b: { index: 2, title: "Bengaluru", thumbnail: { source: "https://upload.wikimedia.org/wikipedia/commons/b.jpg" } } } } });
    const r = await findHotelPhotos("Leela Palace", "Bengaluru"); expect(r.calls).toBe(2); expect(r.photos).toHaveLength(2); expect(urls).toHaveLength(2); expect(r.photos.every((p) => /upload\.wikimedia\.org/.test(p.url))).toBe(true);
  });
  it("nothing found: empty (never a look-alike), not cached for 24 h, never throws; generic names make 0 calls", async () => {
    stub(() => ({ query: { pages: {} } })); const r = await findHotelPhotos("Zxq Residency", "Pune"); expect(r.photos).toEqual([]); expect(r.source).toBe("none"); expect(r.note).toMatch(/nothing is shown/);
    urls = []; const g = await findHotelPhotos("Hotel", "Pune"); expect(g.calls).toBe(0); expect(urls).toHaveLength(0);
    vi.stubGlobal("fetch", async () => { throw new Error("down"); }); resetQuotaCache(); expect((await findHotelPhotos("Leela Palace", "Pune")).photos).toEqual([]);
  });
  it("endpoint: ?hotel= is routed here (same function), and a bad hotel name is sanitised", async () => {
    stub(() => commonsBody(["Leela Palace Pune a.jpg", "Leela Palace Pune b.jpg", "Leela Palace Pune c.jpg"]));
    const res = await media.GET(new Request("http://x/api/media/360-and-photos?hotel=" + encodeURIComponent("Leela Palace<>;\"") + "&city=Pune")); const b = await res.json(); expect(res.status).toBe(200); expect(b.photos.length).toBe(3); expect(decodeURIComponent(urls[0])).not.toMatch(/[<>;"]/);
  });
});
