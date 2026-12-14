import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import type { StayLeg, TripPlan } from "../shared/types/tripPlan";
import RoomTour360 from "./RoomTour360";

const VRCanvas = lazy(() => import("./VRCanvas"));

interface XRNavigator { xr?: { isSessionSupported(mode: string): Promise<boolean> } }
export async function detectImmersiveVR(): Promise<boolean> {
  try { const xr = (navigator as unknown as XRNavigator).xr; return !!xr && (await xr.isSessionSupported("immersive-vr")); } catch { return false; }
}

/** WebXR VR walkthrough for 360° verified stays. "Enter VR" only appears on supported headsets/browsers; everyone else gets the Pannellum 360° tour. */
export default function VRJourneyViewer({ plan }: { plan: TripPlan }) {
  const stays = useMemo(() => plan.steps.filter((s): s is StayLeg => s.type === "hotel_checkin" && s.is_360_verified && !!s.panorama_url), [plan.steps]);
  const [vr, setVr] = useState<boolean | null>(null);
  const [idx, setIdx] = useState(0);
  useEffect(() => { let on = true; void detectImmersiveVR().then((v) => on && setVr(v)); return () => { on = false; }; }, []);
  if (stays.length === 0) return <p className="rounded-xl bg-slate-100 p-3 text-sm text-slate-600">No 360° verified stay in this plan yet. VR and 360° tours are available for Tripzy Direct partner hotels.</p>;
  const stay = stays[Math.min(idx, stays.length - 1)];
  return (
    <section aria-label="VR journey viewer" className="space-y-2">
      {stays.length > 1 && <select value={idx} onChange={(e) => setIdx(Number(e.target.value))} aria-label="Choose stay" className="rounded-lg border border-slate-300 px-2 py-1 text-sm">{stays.map((s, i) => <option key={s.id} value={i}>{s.hotel_name}</option>)}</select>}
      {vr ? <Suspense fallback={<div className="h-72 animate-pulse rounded-2xl bg-slate-200" />}><VRCanvas panoramaUrl={stay.panorama_url as string} /></Suspense> : <RoomTour360 stay={stay} />}
      <p className="text-xs text-slate-600">{vr === null ? "Checking for VR support…" : vr ? "VR headset detected. Use Enter VR for the immersive view." : "VR isn't available on this device, so you're seeing the interactive 360° tour."}</p>
    </section>
  );
}
