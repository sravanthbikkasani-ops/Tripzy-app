import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const walk = (d: string, out: string[] = []): string[] => { for (const f of readdirSync(d)) { const p = join(d, f); statSync(p).isDirectory() ? walk(p, out) : out.push(p); } return out; };
const src = walk("src").filter((f) => /\.(tsx|ts)$/.test(f)); const read = (f: string) => readFileSync(f, "utf8");
const vercel = JSON.parse(read("vercel.json"));

describe("routes: <= 12 serverless functions, none orphaned, every client call lands somewhere", () => {
  const fns = walk("api").filter((f) => /\.ts$/.test(f) && !f.includes("/_lib/") && !f.endsWith("tsconfig.json"));
  it("at most 12 functions, each exports a handler and has a vercel.json entry", () => {
    expect(fns.length).toBeLessThanOrEqual(12); expect(Object.keys(vercel.functions).length).toBeLessThanOrEqual(12);
    for (const f of fns) { expect(read(f), f).toMatch(/export const (GET|POST)\b/); expect(vercel.functions[f.replace(/\\/g, "/")], f).toBeTruthy(); }
    for (const k of Object.keys(vercel.functions)) expect(existsSync(k), k).toBe(true);
  });
  it("every /api/... path the client calls is a real function or a vercel.json rewrite", () => {
    const rewrites = new Set<string>((vercel.rewrites as { source: string }[]).map((r) => r.source)); const found = new Set<string>();
    for (const f of src) for (const m of read(f).matchAll(/["'`](\/api\/[a-z0-9/_-]+)/gi)) found.add(m[1].replace(/\/$/, ""));
    expect(found.size).toBeGreaterThan(10);
    for (const p of found) { const ok = rewrites.has(p) || existsSync(`api${p.slice(4)}.ts`) || existsSync(`api${p.slice(4)}/index.ts`); expect(ok, `no function or rewrite for ${p}`).toBe(true); }
  });
  it("rewrites point at functions that exist", () => { for (const r of vercel.rewrites as { source: string; destination: string }[]) { if (!r.destination.startsWith("/api/")) continue; const fn = r.destination.split("?")[0]; expect(existsSync(`api${fn.slice(4)}.ts`), r.destination).toBe(true); } });
  it("weather rides on the routes function (no 13th function)", () => { expect((vercel.rewrites as { source: string; destination: string }[]).find((r) => r.source === "/api/weather")!.destination).toBe("/api/routes?action=weather"); });
});

describe("images never leave a blank box", () => {
  it("every <img> has an onError fallback (or is the embedded logo / SafeImg)", () => {
    const bad: string[] = []; for (const f of src) for (const m of read(f).matchAll(/<img\b[\s\S]*?\/>/g)) { const t = m[0]; if (/onError=/.test(t) || /LOGO_SRC/.test(t)) continue; bad.push(`${f}: ${t.slice(0, 90)}`); }
    expect(bad).toEqual([]);
  });
  it("SafeImg shows a placeholder for a missing or failing URL", () => { const s = read("src/components/SafeImg.tsx"); expect(s).toContain("onError"); expect(s).toContain("!cur || bad"); });
  it("uploaded tickets (PDF preview) offer 'Open in new tab' and treat HTTP errors as failures", () => { const a = read("src/App.tsx"); expect(a).toContain("pdf-open-tab"); expect(a).toContain('if (!r.ok) throw new Error("HTTP "'); });
  it("CSS background images are not used for content photos", () => { for (const f of src) expect(read(f), f).not.toMatch(/backgroundImage:\s*`?url\(/); });
});

describe("no dead ends", () => {
  it("no placeholder links, empty handlers or 'coming soon' stubs in the UI", () => {
    for (const f of src) { const t = read(f); expect(t, f).not.toMatch(/href="#"|href=\{"#"\}/); expect(t, f).not.toMatch(/onClick=\{\(\) => \{\}\}|onClick=\{\(\) => null\}|onClick=\{undefined\}/); expect(t, f).not.toMatch(/coming soon|lorem ipsum|not implemented/i); }
  });
  it("every <button> in the new disruption / admin / buffer screens has a click handler or is a submit", () => {
    for (const f of ["src/components/DisruptionScreen.tsx", "src/components/AdminDisruption.tsx", "src/components/BufferCard.tsx", "src/components/WeatherStrip.tsx"]) for (const m of read(f).matchAll(/<button\b[^>]*>/g)) expect(m[0], `${f}: ${m[0].slice(0, 80)}`).toMatch(/onClick=|type="submit"/);
  });
  it("every tab/option in the Explore, Planner and Admin filters maps to handled state (status filters cover every admin status)", () => { const a = read("src/App.tsx"); expect(a).toContain('const FILTER_STATUSES = ["all", ...ADMIN_STATUSES]'); for (const s of ["rebooking_requested", "rebooked", "refund_requested", "refund_approved", "refund_rejected"]) expect(a).toContain(`"${s}"`); });
  it("env var names are unchanged", () => { const all = walk("api").filter((f) => f.endsWith(".ts")).map(read).join("\n") + read("src/App.tsx"); for (const k of ["GEOAPIFY_API_KEY", "HOTELBEDS_API_KEY", "HOTELBEDS_SECRET", "GEMINI_API_KEY", "SARVAM_API_KEY", "RAPIDAPI_IRCTC_KEY", "VITE_SUPABASE_URL"]) expect(all, k).toContain(k); });
  it("App.tsx never imports the same name twice (an esbuild error that // @ts-nocheck hides from tsc)", () => {
    const src = readFileSync("src/App.tsx", "utf8"); const names: string[] = [];
    for (const m of src.matchAll(/^import\s+(?:type\s+)?([^;]+?)\s+from\s+["'][^"']+["'];?$/gm)) { const clause = m[1]; const def = /^([A-Za-z_$][\w$]*)\s*(?:,|$)/.exec(clause)?.[1]; if (def) names.push(def); const named = /\{([^}]*)\}/.exec(clause)?.[1]; if (named) for (const part of named.split(",")) { const t = part.trim().replace(/^type\s+/, ""); if (t) names.push(t.split(/\s+as\s+/).pop()!.trim()); } const ns = /\*\s+as\s+([\w$]+)/.exec(clause)?.[1]; if (ns) names.push(ns); }
    const dup = names.filter((n, i) => names.indexOf(n) !== i); expect(dup).toEqual([]);
  });
  it("new quota-capped providers: exact env names, server-side only, no new Vercel function", () => {
    const apiSrc = ["api/_lib/tomtom.ts", "api/_lib/mapillary.ts", "api/_lib/staticmap.ts"].map((f) => readFileSync(f, "utf8")).join("\n"); expect(apiSrc).toContain('"TOMTOM_API_KEY"'); expect(apiSrc).toContain('"MAPILLARY_ACCESS_TOKEN"'); expect(apiSrc).toContain('"GEOAPIFY_API_KEY"');
    for (const f of readdirSync("src", { recursive: true }) as string[]) if (/\.(tsx?|jsx?)$/.test(f)) { const t = readFileSync(`src/${f}`, "utf8"); expect(t, f).not.toMatch(/TOMTOM_API_KEY|MAPILLARY_ACCESS_TOKEN|api\.tomtom\.com|graph\.mapillary\.com|maps\.geoapify\.com/); }
    expect(readFileSync("api/health.ts", "utf8")).toContain("traffic_tomtom");
  });
});
