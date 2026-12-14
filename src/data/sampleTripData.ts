import type { DirectorInput } from "../utils/videoDirector";

/**
 * Sample door-to-door trip: Andhra Pradesh (Vijayawada) -> Bengaluru.
 * Coordinates are real places. The 360° panoramas are Pannellum's public sample images (2:1 equirectangular, CORS-enabled): generic scenery, NOT Bengaluru;
 * replace them with your own captures or let /api/media/360-and-photos find Wikimedia Commons panoramas for the city.
 * The .glb is Google's public <model-viewer> sample asset (a stand-in 3D model): swap `ar_model_url` per landmark when you have one.
 * `videoClipUrl` is an optional per-stop slot: when set (and CORS-enabled) the film plays that clip instead of the Ken Burns photo.
 */
/** Local models shipped in public/models (checked by a test so they can never 404). iOS Quick Look: model-viewer builds a USDZ from the .glb when no ios-src is given. */
export const LOCAL_MODELS = ["/models/landmark-dome.glb", "/models/landmark-temple.glb", "/models/landmark-gateway.glb"] as const;
export const SAMPLE_GLB_URL = LOCAL_MODELS[0];
export const MODEL_LANDMARK = SAMPLE_GLB_URL;
export const modelFor = (place: string) => (/temple|fort|palace|ghat|shrine|hill|nandi/i.test(place) ? LOCAL_MODELS[1] : /gate|arch|city|market|bengaluru|bangalore|delhi|mumbai/i.test(place) ? LOCAL_MODELS[2] : LOCAL_MODELS[0]);
export const SAMPLE_USDZ_URL: string | undefined = undefined; /* no .usdz is shipped; Quick Look uses the one model-viewer generates from the .glb */
export const MODEL_USDZ = SAMPLE_USDZ_URL;
export const SAMPLE_PANORAMAS = [
  { url: "https://pannellum.org/images/alma.jpg", label: "Open landscape (sample)", hotspots: [{ label: "Look east", yaw: 90, pitch: 0 }, { label: "Look west", yaw: -90, pitch: 0 }] },
  { url: "https://pannellum.org/images/cerro-toco-0.jpg", label: "Mountain view (sample)", hotspots: [{ label: "Valley", yaw: 40, pitch: -5 }, { label: "Peak", yaw: -30, pitch: 10 }] },
  { url: "https://pannellum.org/images/jfk.jpg", label: "City square (sample)", hotspots: [{ label: "Skyline", yaw: 0, pitch: 15 }] },
];
export const SAMPLE_ROUTE_POINTS = [
  { label: "Home · Vijayawada, Andhra Pradesh", mode: "home", lat: 16.5062, lng: 80.648, arrive: "05:30" },
  { label: "Boarding Station · Vijayawada Junction", mode: "cab", lat: 16.5183, lng: 80.6199, arrive: "06:05" },
  { label: "Destination Station · KSR Bengaluru City Junction", mode: "train", lat: 12.9784, lng: 77.5694, arrive: "14:40" },
  { label: "Hotel · near MG Road, Bengaluru", mode: "cab", lat: 12.9756, lng: 77.6068, arrive: "15:30" },
];
export const SAMPLE_TRIP: DirectorInput = {
  title: "Andhra Pradesh to Bengaluru, door to door",
  origin: "Vijayawada, Andhra Pradesh", destination: "Bengaluru, Karnataka", dates: "12–15 Jan", travellers: 2,
  legs: [
    { mode: "Cab", label: "Home → Vijayawada Junction", detail: "Doorstep pickup" },
    { mode: "Train", label: "Vijayawada Junction → KSR Bengaluru City", detail: "Overnight / day express" },
    { mode: "Cab", label: "KSR Bengaluru City → Hotel near MG Road" },
  ],
  stops: [
    { id: "st1", name: "Lalbagh Botanical Garden", note: "A 240-acre garden with a glasshouse and rock formations older than the city", minutes: 120, day: 1, time: "9:00 AM" },
    { id: "st2", name: "Bangalore Palace", note: "Tudor-style palace with carved wood interiors", minutes: 90, day: 1, time: "12:30 PM", videoClipUrl: undefined },
    { id: "st3", name: "Cubbon Park & Vidhana Soudha", note: "Green heart of the city beside the granite state legislature", minutes: 75, day: 2, time: "9:30 AM" },
    { id: "st4", name: "Bull Temple, Basavanagudi", note: "A 16th-century temple to Nandi on a rocky hill", minutes: 60, day: 2, time: "12:00 PM" },
    { id: "st5", name: "Commercial Street", note: "Evening shopping, street snacks and filter coffee", minutes: 120, day: 2, time: "5:00 PM" },
  ],
  points: SAMPLE_ROUTE_POINTS,
  hotel: { name: "Hotel near MG Road", area: "MG Road", photos: [] },
  assets: { panoramas: SAMPLE_PANORAMAS.map((p) => p.url), photos: [], glb: SAMPLE_GLB_URL, usdz: SAMPLE_USDZ_URL, hotelPhotos: [] },
};
