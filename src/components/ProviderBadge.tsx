import type { ProviderInfo } from "../shared/types/tripPlan";

const STYLE: Record<ProviderInfo["state"], string> = {
  live: "bg-emerald-100 text-emerald-800", estimate: "bg-amber-100 text-amber-900", pending: "bg-slate-200 text-slate-700",
};
const TEXT: Record<ProviderInfo["state"], string> = { live: "Live", estimate: "Estimate", pending: "Awaiting API" };

/** Never show an estimate as a live price: every fare carries one of these. */
export default function ProviderBadge({ provider, className = "" }: { provider: ProviderInfo; className?: string }) {
  return <span title={provider.message ?? provider.name} className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${STYLE[provider.state]} ${className}`}>{TEXT[provider.state]} · {provider.name}</span>;
}

export function PendingNotice({ title, message }: { title: string; message: string }) {
  return (
    <div role="status" className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-4 text-sm text-slate-700">
      <div className="font-extrabold text-slate-900">{title}</div><p className="mt-0.5">{message}</p>
    </div>
  );
}
