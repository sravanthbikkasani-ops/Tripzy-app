import { useMemo, useState } from "react";
import { CheckCircle2, XCircle } from "lucide-react";
import ARModelViewer from "./ARModelViewer";

export const DEFAULT_CABIN_CM: [number, number, number] = [55, 35, 25];
/** True when the bag fits the envelope in any of the 6 axis-aligned orientations */
export function bagFits(bag: [number, number, number], limit: [number, number, number]): boolean {
  const a = [...bag].sort((x, y) => x - y); const b = [...limit].sort((x, y) => x - y);
  return a.every((v, i) => v <= b[i]);
}

interface Props { limitCm?: [number, number, number]; weightLimitKg?: number; carrier?: string; modelSrc?: string }

/** 1:1-scale 3D envelope of the cabin-baggage limit, placeable in AR, plus a quick numeric check. */
export default function CabinBagAR({ limitCm = DEFAULT_CABIN_CM, weightLimitKg, carrier, modelSrc }: Props) {
  const [l, w, h] = limitCm;
  const isDefault = limitCm.join() === DEFAULT_CABIN_CM.join();
  const [bag, setBag] = useState<[string, string, string]>(["", "", ""]);
  const parsed = bag.map(Number) as [number, number, number];
  const entered = bag.every((x) => x.trim() !== "" && Number(x) > 0);
  const fits = useMemo(() => (entered ? bagFits(parsed, limitCm) : null), [entered, parsed, limitCm]);
  return (
    <section aria-label="Cabin bag AR fit check" className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div>
        <h3 className="text-base font-extrabold text-slate-900">Cabin bag fit check{carrier ? ` · ${carrier}` : ""}</h3>
        <p className="text-sm text-slate-600">Allowed: <b>{l} × {w} × {h} cm</b>{weightLimitKg ? ` · up to ${weightLimitKg} kg` : ""}. Place the box in your room in AR and hold your bag next to it before paying for a check-in bag.</p>
      </div>
      {isDefault || modelSrc ? <ARModelViewer src={modelSrc ?? "/models/cabin-bag-55x35x25.glb"} alt={`Cabin bag size limit, ${l} by ${w} by ${h} centimetres`} arScale="fixed" height={240} autoRotate />
        : <p className="rounded-lg bg-amber-50 p-2 text-xs font-semibold text-amber-900">This airline's limit ({l} × {w} × {h} cm) has no AR model yet. Use the number check below.</p>}
      <fieldset className="grid grid-cols-3 gap-2">
        <legend className="mb-1 text-xs font-bold text-slate-600">Or enter your bag's size (cm)</legend>
        {(["Length", "Width", "Height"] as const).map((n, i) => (
          <label key={n} className="text-xs font-semibold text-slate-600">{n}
            <input inputMode="decimal" value={bag[i]} onChange={(e) => setBag((b) => b.map((x, k) => (k === i ? e.target.value.replace(/[^\d.]/g, "") : x)) as [string, string, string])} className="mt-0.5 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm text-slate-900" />
          </label>
        ))}
      </fieldset>
      {fits !== null && (fits
        ? <p role="status" className="flex items-center gap-1.5 text-sm font-bold text-emerald-700"><CheckCircle2 size={16} />Fits the cabin limit. You can skip a check-in bag.</p>
        : <p role="status" className="flex items-center gap-1.5 text-sm font-bold text-red-700"><XCircle size={16} />Larger than the cabin limit. You may need a check-in bag (fees are shown before you pay).</p>)}
    </section>
  );
}
