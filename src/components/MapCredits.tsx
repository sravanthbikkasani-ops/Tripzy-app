/** Required attribution for the map, route, traffic and street-level data Tripzy shows. */
export const MAP_CREDITS = "©️ OpenStreetMap contributors · Powered by Geoapify · Traffic by TomTom · Imagery via Mapillary";
export default function MapCredits({ className = "" }: { className?: string }) {
  return <p data-testid="map-credits" className={`text-center text-[10px] leading-snug text-slate-500 ${className}`}>{MAP_CREDITS}</p>;
}
