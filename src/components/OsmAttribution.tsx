/** Required attribution wherever OpenStreetMap-derived data (maps, routes, geocoding) is shown. */
export default function OsmAttribution({ className = "" }: { className?: string }) {
  return <span className={`text-[10px] text-slate-500 ${className}`}>© OpenStreetMap contributors</span>;
}
