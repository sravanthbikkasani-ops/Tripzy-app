import { randomUUID } from "node:crypto";
import { HttpError, handle, json, requireEnv, upstream } from "../_lib/http.js";
import type { PartnerSubmissionMeta, PartnerSubmissionResponse } from "../../src/shared/types/tripPlan";

const BUCKET = "partner-panoramas";
const TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
/** Vercel caps request bodies at 4.5 MB; setting VERCEL_SUPPORT_LARGE_REQUEST_BODY=1 (public beta, Node runtime) raises it to 20 MiB. */
const maxTotal = () => (process.env.VERCEL_SUPPORT_LARGE_REQUEST_BODY === "1" ? 19_000_000 : 4_300_000);
const clean = (s: unknown, n: number) => String(s ?? "").trim().slice(0, n);

/**
 * POST /api/partner/properties (multipart: meta JSON + panorama_0..n) — stores a Tripzy Direct submission in Supabase
 * (table `partner_properties`, private Storage bucket `partner-panoramas`) using the service-role key. Run supabase-partner.sql first.
 * LIMIT: Vercel rejects bodies above ~4.5 MB before this code runs. Set VERCEL_SUPPORT_LARGE_REQUEST_BODY=1 to allow up to 20 MiB; larger panoramas need direct-to-Storage uploads (a small client change).
 */
export const POST = handle(async (req) => {
  const [base, serviceKey] = requireEnv("Tripzy partner service", "VITE_SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY");
  const root = base.replace(/\/$/, "");
  let form: FormData; try { form = await req.formData(); } catch { throw new HttpError(400, "Send the submission as multipart form data."); }
  let meta: PartnerSubmissionMeta; try { meta = JSON.parse(String(form.get("meta") ?? "")); } catch { throw new HttpError(400, "meta must be valid JSON."); }
  const need = (v: unknown, f: string, min = 2) => { const s = clean(v, 200); if (s.length < min) throw new HttpError(400, `${f} is required.`); return s; };
  const row = {
    property_name: need(meta.property_name, "Property name"), city: need(meta.city, "City"), address: need(meta.address, "Address", 8), contact_name: need(meta.contact_name, "Manager name"),
    contact_email: clean(meta.contact_email, 120), contact_phone: clean(meta.contact_phone, 20).replace(/\D/g, ""), gstin: clean(meta.gstin, 15).toUpperCase() || null,
  };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(row.contact_email)) throw new HttpError(400, "Enter a valid email.");
  if (!/^[6-9]\d{9}$/.test(row.contact_phone)) throw new HttpError(400, "Enter a valid 10-digit Indian mobile number.");
  if (row.gstin && !/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/.test(row.gstin)) throw new HttpError(400, "That doesn't look like a valid GSTIN.");
  const files: [string, File][] = []; form.forEach((v, k) => { if (/^panorama_\d+$/.test(k) && typeof v !== "string") files.push([k, v as File]); });
  if (!files.length) throw new HttpError(400, "Add at least one room panorama.");
  if (files.length > 12) throw new HttpError(400, "A submission can include up to 12 panoramas.");
  let total = 0; for (const [, f] of files) { total += f.size; if (!TYPES.has(f.type)) throw new HttpError(400, `${f.name}: use a JPG, PNG or WebP image.`); }
  if (total > maxTotal()) throw new HttpError(413, `These files are too large for one upload (limit ${Math.floor(maxTotal() / 1_000_000)} MB in total). Compress the panoramas and try again.`);

  const id = randomUUID(); const auth = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` };
  const rooms: unknown[] = [];
  for (const [k, f] of files) {
    const i = Number(k.split("_")[1]); const m = (meta.rooms ?? [])[i] ?? ({} as Partial<PartnerSubmissionMeta["rooms"][number]>);
    const path = `${id}/${i}-${f.name.replace(/[^A-Za-z0-9._-]/g, "_").slice(-60)}`;
    await upstream("Supabase Storage", `${root}/storage/v1/object/${BUCKET}/${path}`, { method: "POST", headers: { ...auth, "Content-Type": f.type, "x-upsert": "false" }, body: Buffer.from(await f.arrayBuffer()) }, 30_000);
    rooms.push({ room_name: clean(m.room_name, 80), room_code: clean(m.room_code, 10) || "HAB", storage_path: path, width: Number(m.width) || null, height: Number(m.height) || null, hotspots: Array.isArray(m.hotspots) ? m.hotspots.slice(0, 20) : [] });
  }
  await upstream("Supabase", `${root}/rest/v1/partner_properties`, { method: "POST", headers: { ...auth, "Content-Type": "application/json", Prefer: "return=minimal" }, body: JSON.stringify({ id, ...row, rooms, status: "received" }) }, 15_000);
  return json({ submission_id: id, status: "received" } satisfies PartnerSubmissionResponse);
});
