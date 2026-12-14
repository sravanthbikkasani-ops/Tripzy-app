import type { SightseeingStep } from "../shared/types/tripPlan";
import ARModelViewer from "./ARModelViewer";

const SHAPES = [
  { re: /(taj|tomb|mausoleum|mosque|masjid|dargah|dome|gol gumbaz|palace)/i, src: "/models/landmark-dome.glb", label: "domed monument" },
  { re: /(gate|arch|darwaza|gateway|fort|qila)/i, src: "/models/landmark-gateway.glb", label: "gateway" },
] as const;
const DEFAULT_SHAPE = { src: "/models/landmark-temple.glb", label: "tiered tower" };
export const pickLandmarkShape = (s: Pick<SightseeingStep, "title" | "category">) => SHAPES.find((x) => x.re.test(s.title)) ?? (s.category === "monument" || s.category === "temple" ? DEFAULT_SHAPE : DEFAULT_SHAPE);

/** Places a miniature of the landmark on a table in AR. Uses the step's own hosted model when supplied, else a clearly-labelled stylised miniature. */
export default function LandmarkAR({ step }: { step: SightseeingStep }) {
  const own = !!step.ar_model_url; const shape = pickLandmarkShape(step);
  return (
    <section aria-label={`AR preview · ${step.title}`} className="space-y-2">
      <ARModelViewer src={step.ar_model_url ?? shape.src} iosSrc={step.ar_model_ios_url} alt={`3D miniature of ${step.title}`} arScale="auto" height={220} autoRotate />
      <p className="text-xs text-slate-600">{own ? "3D model supplied for this landmark." : `Stylised ${shape.label} miniature — a generic shape, not a scan of ${step.title}.`} Tap “View in your space” to place it on a table.</p>
    </section>
  );
}
