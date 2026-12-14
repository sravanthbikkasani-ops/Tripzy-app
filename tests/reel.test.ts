import { describe, expect, it } from "vitest";
import { planReel, MIN_TOTAL_SECONDS, fmtClock, type Shot } from "../src/components/TripReel";

const mk = (n: number): Shot[] => Array.from({ length: n }, (_, i) => ({ src: `https://x/${i}.jpg`, kicker: "K", title: `T${i}`, caption: "c" }));
describe("trip trailer timeline", () => {
  it("is never shorter than 2 minutes, whatever the number of photos", () => {
    for (const n of [0, 1, 3, 8, 14, 15, 20, 40]) { const r = planReel(mk(n)); expect(r.total).toBeGreaterThanOrEqual(MIN_TOTAL_SECONDS); expect(r.per).toBeGreaterThanOrEqual(6); expect(r.per).toBeLessThanOrEqual(14); expect(r.total).toBe(r.list.length * r.per); }
  });
  it("pads short lists with a Highlights pass instead of freezing one picture", () => { const r = planReel(mk(3)); expect(r.list.length).toBeGreaterThanOrEqual(15); expect(r.list.slice(3).every((s) => s.kicker === "HIGHLIGHTS")).toBe(true); });
  it("formats the clock", () => { expect(fmtClock(0)).toBe("0:00"); expect(fmtClock(125.9)).toBe("2:05"); });
});
