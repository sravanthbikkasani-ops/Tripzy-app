import { bufferLines, buffersOf, fmtStamp, fmtTime } from "../utils/buffers";
import type { BufferTimes } from "../utils/buffers";

/** The exact times Tripzy works to: T − 2h alert, T − 15m dispatch, cab pickup and arrival pickup. Shows the old time struck through when a delay moved it. */
export default function BufferCard({ row, buffers, compact = false, title = "YOUR CAB & ALERT TIMES" }: { row?: unknown; buffers?: BufferTimes | null; compact?: boolean; title?: string }) {
  const b = buffers ?? buffersOf(row); const lines = bufferLines(b);
  if (!b || !lines.length) return null;
  const shown = compact ? lines.filter((l) => l.key === "pickup" || l.key === "arrival") : lines;
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-3" data-testid="buffer-card">
      <div className="flex items-center justify-between"><div className="text-xs font-bold text-slate-600">{title}</div>{b.delayMin > 0 && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-extrabold text-amber-900" data-testid="buffer-delay">Delay +{b.delayMin} min applied</span>}</div>
      <ul className="mt-1 divide-y divide-slate-100">
        {shown.map((l) => (
          <li key={l.key} data-testid={`buf-${l.key}`} className="flex items-start justify-between gap-3 py-1.5 text-sm text-slate-900">
            <div className="min-w-0"><div className="font-bold">{l.label}</div><div className="text-[11px] text-slate-500">{l.note}</div></div>
            <div className="shrink-0 text-right"><div className="font-mono text-base font-extrabold text-blue-800">{compact ? fmtTime(l.at) : fmtStamp(l.at)}</div>{l.was !== null && l.was !== l.at && <div className="font-mono text-[11px] text-slate-400 line-through" data-testid={`buf-was-${l.key}`}>{compact ? fmtTime(l.was) : fmtStamp(l.was)}</div>}</div>
          </li>))}
      </ul>
      {b.warnings.map((w) => <p key={w} className="mt-1 text-[11px] font-semibold text-amber-800">{w}</p>)}
    </div>
  );
}
