import SafeImg from "../components/SafeImg";
import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, Loader2, Plus, Trash2, UploadCloud } from "lucide-react";
import RoomTour360 from "../components/RoomTour360";
import { PendingNotice } from "../components/ProviderBadge";
import { api, isPending } from "../services/api";
import type { PanoHotspot, PartnerRoomUpload, StayLeg } from "../shared/types/tripPlan";

const MAX_MB = 25; const MIN_W = 2048; const RATIO_TOL = 0.04;
interface RoomDraft { key: string; name: string; code: string; file: File; url: string; w: number; h: number; hotspots: PanoHotspot[] }
const uid = () => Math.random().toString(36).slice(2, 9);

export function checkPanorama(w: number, h: number, bytes: number): string | null {
  if (bytes > MAX_MB * 1024 * 1024) return `File is larger than ${MAX_MB} MB.`;
  if (Math.abs(w / h - 2) > RATIO_TOL * 2) return `Panorama must be 2:1 equirectangular (yours is ${(w / h).toFixed(2)}:1).`;
  if (w < MIN_W) return `Panorama is too small (${w}px wide). Use at least ${MIN_W}px.`;
  return null;
}
const readSize = (url: string) => new Promise<{ w: number; h: number }>((res, rej) => { const i = new Image(); i.onload = () => res({ w: i.naturalWidth, h: i.naturalHeight }); i.onerror = () => rej(new Error("Not a readable image")); i.src = url; });

export default function PartnerUploadPage({ onBack }: { onBack?: () => void }) {
  const [f, setF] = useState({ property_name: "", city: "", address: "", contact_name: "", contact_email: "", contact_phone: "", gstin: "" });
  const [rooms, setRooms] = useState<RoomDraft[]>([]);
  const [errs, setErrs] = useState<string[]>([]);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<{ kind: "ok" | "pending" | "error"; text: string } | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  useEffect(() => () => rooms.forEach((r) => URL.revokeObjectURL(r.url)), []); // eslint-disable-line react-hooks/exhaustive-deps

  const v = {
    property_name: f.property_name.trim().length >= 2, city: f.city.trim().length >= 2, address: f.address.trim().length >= 8, contact_name: f.contact_name.trim().length >= 2,
    contact_email: /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(f.contact_email.trim()), contact_phone: /^[6-9]\d{9}$/.test(f.contact_phone.replace(/\D/g, "")), gstin: !f.gstin || /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/.test(f.gstin.trim().toUpperCase()),
  };
  const ok = Object.values(v).every(Boolean) && rooms.length > 0;

  const addFiles = async (files: FileList | null) => {
    if (!files) return; const bad: string[] = []; const next: RoomDraft[] = [];
    for (const file of Array.from(files)) {
      if (!/^image\/(jpeg|png|webp)$/.test(file.type)) { bad.push(`${file.name}: use a JPG, PNG or WebP image.`); continue; }
      const url = URL.createObjectURL(file);
      try { const { w, h } = await readSize(url); const e = checkPanorama(w, h, file.size); if (e) { bad.push(`${file.name}: ${e}`); URL.revokeObjectURL(url); continue; } next.push({ key: uid(), name: file.name.replace(/\.[^.]+$/, "").replace(/[-_]/g, " "), code: "HAB", file, url, w, h, hotspots: [] }); }
      catch (e) { bad.push(`${file.name}: ${(e as Error).message}`); URL.revokeObjectURL(url); }
    }
    setErrs(bad); setRooms((r) => [...r, ...next]);
  };
  const upd = (key: string, patch: Partial<RoomDraft>) => setRooms((r) => r.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  const addHotspot = (key: string) => setRooms((r) => r.map((x) => { if (x.key !== key) return x; const other = r.find((o) => o.key !== key); if (!other) return x; return { ...x, hotspots: [...x.hotspots, { id: uid(), yaw: 0, pitch: 0, label: `To ${other.name}`, target_panorama_url: other.url }] }; }));
  const stayFor = (r: RoomDraft): StayLeg => ({ id: r.key, type: "hotel_checkin", title: f.property_name, hotel_name: f.property_name || "Your property", nights: 1, rooms: 1, per_night: 0, photos: [], is_360_verified: true, panorama_url: r.url, panorama_hotspots: r.hotspots, room_name: r.name, start_iso: new Date().toISOString() });

  const submit = async () => {
    setTouched(true); if (!ok) return; setBusy(true); setRes(null);
    const meta = { ...f, gstin: f.gstin.trim().toUpperCase() || undefined, contact_phone: f.contact_phone.replace(/\D/g, ""), rooms: rooms.map<PartnerRoomUpload>((r) => ({ room_name: r.name, room_code: r.code, file_name: r.file.name, width: r.w, height: r.h, hotspots: r.hotspots.map((h) => ({ ...h, target_panorama_url: h.target_panorama_url ? rooms.find((o) => o.url === h.target_panorama_url)?.file.name : undefined })) })) };
    try { const r = await api.partnerSubmit(meta, rooms.map((x) => x.file)); setRes({ kind: "ok", text: `Received. Reference ${r.submission_id}. Our team verifies the property and your rooms go live with the 360° verified badge.` }); }
    catch (e) { setRes(isPending(e) ? { kind: "pending", text: "Partner onboarding isn't connected to the backend yet. Your files stay in this browser; nothing was uploaded." } : { kind: "error", text: e instanceof Error ? e.message : "Upload failed" }); }
    finally { setBusy(false); }
  };

  const Field = ({ k, label, type = "text", hint }: { k: keyof typeof f; label: string; type?: string; hint?: string }) => (
    // called as a function (not <Field/>) so the input keeps focus between keystrokes
    <label className="block text-xs font-bold text-slate-600">{label}<input type={type} value={f[k]} onChange={(e) => setF((x) => ({ ...x, [k]: e.target.value }))} aria-invalid={touched && !v[k]} className={`mt-0.5 w-full rounded-lg border px-3 py-2 text-sm text-slate-900 ${touched && !v[k] ? "border-red-500" : "border-slate-300"}`} />
      {touched && !v[k] && <span role="alert" className="text-[11px] font-semibold text-red-600">{hint ?? "Please check this field."}</span>}</label>);
  const pv = useMemo(() => rooms.find((r) => r.key === preview) ?? rooms[0], [rooms, preview]);

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4 px-4 pb-24 pt-4">
      <header className="flex items-center justify-between"><div><h1 className="text-2xl font-black text-slate-900">Tripzy Direct · Partner portal</h1><p className="text-sm text-slate-600">List your property and add 360° room tours to earn the “360° verified” badge.</p></div>{onBack && <button type="button" onClick={onBack} className="rounded-full border border-slate-300 px-3 py-1.5 text-sm font-bold text-slate-700">Back</button>}</header>
      <section className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-2" aria-label="Property details">
        {Field({ k: "property_name", label: "Property name" })}{Field({ k: "city", label: "City" })}<div className="sm:col-span-2">{Field({ k: "address", label: "Full address", hint: "Enter the full street address." })}</div>
        {Field({ k: "contact_name", label: "Manager name" })}{Field({ k: "contact_phone", label: "Mobile number", type: "tel", hint: "Enter a valid 10-digit Indian mobile number." })}{Field({ k: "contact_email", label: "Email", type: "email", hint: "Enter a valid email." })}{Field({ k: "gstin", label: "GSTIN (optional)", hint: "That doesn't look like a valid GSTIN." })}
      </section>
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm" aria-label="Room panoramas">
        <div><h2 className="font-extrabold text-slate-900">Room panoramas</h2><p className="text-xs text-slate-600">2:1 equirectangular images (JPG/PNG/WebP), at least {MIN_W}px wide, up to {MAX_MB} MB each. Most 360° cameras and phone “Photo Sphere” apps export this format.</p></div>
        <label className="flex cursor-pointer flex-col items-center gap-1 rounded-xl border-2 border-dashed border-slate-300 p-6 text-center text-sm font-bold text-slate-700 hover:bg-slate-50"><UploadCloud size={24} />Choose panorama images<input type="file" accept="image/jpeg,image/png,image/webp" multiple className="sr-only" onChange={(e) => { void addFiles(e.target.files); e.target.value = ""; }} /></label>
        {errs.map((e) => <p key={e} role="alert" className="text-xs font-semibold text-red-600">{e}</p>)}
        {touched && rooms.length === 0 && <p role="alert" className="text-xs font-semibold text-red-600">Add at least one room panorama.</p>}
        {rooms.map((r) => (
          <div key={r.key} className="space-y-2 rounded-xl bg-slate-50 p-3">
            <div className="flex items-center gap-2"><SafeImg src={r.url} alt="Room photo" className="h-12 w-24 rounded-md object-cover" /><input value={r.name} onChange={(e) => upd(r.key, { name: e.target.value })} aria-label="Room name" className="min-w-0 flex-1 rounded-lg border border-slate-300 px-2 py-1.5 text-sm text-slate-900" />
              <select value={r.code} onChange={(e) => upd(r.key, { code: e.target.value })} aria-label="Room type" className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm"><option value="HAB">Standard (HAB)</option><option value="DBL">Double</option><option value="SUI">Suite</option><option value="FAM">Family</option></select>
              <button type="button" aria-label={`Remove ${r.name}`} onClick={() => { URL.revokeObjectURL(r.url); setRooms((x) => x.filter((o) => o.key !== r.key)); }} className="rounded-lg bg-red-50 p-2 text-red-600"><Trash2 size={16} /></button></div>
            <div className="text-[11px] text-slate-500">{r.w} × {r.h}px · {(r.file.size / 1048576).toFixed(1)} MB</div>
            {r.hotspots.map((h) => <div key={h.id} className="flex flex-wrap items-center gap-2 text-xs"><span className="font-bold">Doorway →</span>
              <select value={h.target_panorama_url} onChange={(e) => upd(r.key, { hotspots: r.hotspots.map((x) => (x.id === h.id ? { ...x, target_panorama_url: e.target.value, label: `To ${rooms.find((o) => o.url === e.target.value)?.name ?? "room"}` } : x)) })} className="rounded border border-slate-300 px-1 py-1">{rooms.filter((o) => o.key !== r.key).map((o) => <option key={o.key} value={o.url}>{o.name}</option>)}</select>
              <label>Direction <input type="range" min={-180} max={180} value={h.yaw} onChange={(e) => upd(r.key, { hotspots: r.hotspots.map((x) => (x.id === h.id ? { ...x, yaw: Number(e.target.value) } : x)) })} /></label>
              <button type="button" onClick={() => upd(r.key, { hotspots: r.hotspots.filter((x) => x.id !== h.id) })} className="font-bold text-red-600">Remove</button></div>)}
            {rooms.length > 1 && <button type="button" onClick={() => addHotspot(r.key)} className="flex items-center gap-1 text-xs font-bold text-blue-700"><Plus size={12} />Add doorway to another room</button>}
          </div>))}
        {pv && <div className="space-y-1"><div className="flex items-center gap-2"><span className="text-xs font-extrabold uppercase text-slate-500">Preview</span>{rooms.length > 1 && <select value={pv.key} onChange={(e) => setPreview(e.target.value)} aria-label="Preview room" className="rounded border border-slate-300 px-1 py-0.5 text-xs">{rooms.map((r) => <option key={r.key} value={r.key}>{r.name}</option>)}</select>}</div><RoomTour360 key={pv.key + pv.hotspots.length} stay={stayFor(pv)} /></div>}
      </section>
      {res && (res.kind === "pending" ? <PendingNotice title="Partner service awaiting configuration" message={res.text} /> : res.kind === "ok" ? <p role="status" className="flex items-center gap-1.5 rounded-lg bg-emerald-50 p-3 text-sm font-bold text-emerald-800"><CheckCircle2 size={16} />{res.text}</p> : <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm font-semibold text-red-700">{res.text}</p>)}
      <button type="button" onClick={() => void submit()} disabled={busy} className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-700 py-3 text-base font-extrabold text-white disabled:opacity-60">{busy && <Loader2 size={18} className="animate-spin" />}Submit for verification</button>
    </div>
  );
}
