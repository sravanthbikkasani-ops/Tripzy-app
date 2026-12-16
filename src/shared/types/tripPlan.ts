/**
 * Tripzy — shared data contracts (single source of truth).
 * Imported by the React client and mirrored by the backend (/api/*).
 * Money is always whole Indian rupees (INR, integer). Times are ISO-8601 strings with offset.
 */

export type Inr = number;
export type LatLng = { lat: number; lng: number };

/** Where a number came from. The UI never shows a non-"live" value as a live quote. */
export type ProviderState = "live" | "estimate" | "pending";
export interface ProviderInfo {
  /** e.g. "Hotelbeds", "Indian Rail API", "Tripzy Direct", "Tripzy offline planner" */
  name: string;
  state: ProviderState;
  /** Human readable, shown as a badge tooltip, e.g. "Awaiting API configuration" */
  message?: string;
  fetched_at_iso?: string;
}

/* ---------------------------------- fares --------------------------------- */
export interface FareLine { label: string; amount: Inr }
export interface CancellationRule {
  /** Hours before departure / check-in from which `refund_percent` applies */
  from_hours_before: number;
  refund_percent: number;
  note?: string;
}
export interface FareBreakdown {
  base_fare: Inr;
  /** Exact GST / taxes, itemised (e.g. "GST 5%", "Airport user fee") */
  taxes: FareLine[];
  /** Any other statutory or provider fees, itemised. Never pre-checked add-ons. */
  fees: FareLine[];
  total: Inr;
  cancellation_rules: CancellationRule[];
  provider: ProviderInfo;
}

/* --------------------------------- ride legs ------------------------------- */
export type RideKind = "auto_rickshaw" | "mini_cab";
export interface FareCalcInput { distanceKm: number; pickupTime: Date | string | number }
export interface RideFareResult {
  kind: RideKind;
  distanceKm: number;
  base: Inr;
  extra_distance: Inr;
  pickup_buffer: Inr;
  night_multiplier: 1 | 1.5;
  is_night_fare: boolean;
  total: Inr;
}
export type NammaYatriStatus = "scheduled" | "window_open" | "booked" | "missed" | "cancelled";
export interface NammaYatriBookingTask {
  leg_id: string;
  ride_kind: RideKind;
  pickup: { label: string; coords?: LatLng };
  drop: { label: string; coords?: LatLng };
  /** Scheduled pickup */
  pickup_time_iso: string;
  /** pickup_time − 15 minutes: when the concierge opens the manual booking window */
  trigger_time_iso: string;
  distance_km: number;
  fare: RideFareResult;
  /** Upfront-collected amount held in the Tripzy Escrowed Ride Wallet */
  escrow_amount: Inr;
  escrow_state: "awaiting_payment" | "paid_to_tripzy_escrowed_ride_wallet" | "released" | "refunded";
  status: NammaYatriStatus;
  booking_reference?: string;
  booked_at_iso?: string;
}

/* ------------------------------- itinerary steps --------------------------- */
export type TransitMode = "train" | "flight" | "bus" | "cab" | "auto" | "metro" | "walk";
interface StepBase {
  id: string;
  title: string;
  subtitle?: string;
  start_iso: string;
  end_iso?: string;
  duration_min?: number;
  /** Amount payable upfront through Tripzy for this step (0 = free / pay at venue). */
  fare?: FareBreakdown;
  location?: { label: string; coords?: LatLng };
}
export interface RouteGeometry {
  distance_km: number;
  duration_min: number;
  /** [lat, lng] pairs from Geoapify / OSM routing */
  polyline: [number, number][];
  attribution: "© OpenStreetMap contributors";
}
export interface TransitLeg extends StepBase {
  type: "transit_leg";
  mode: TransitMode;
  from: { label: string; coords?: LatLng };
  to: { label: string; coords?: LatLng };
  operator?: string;
  /** train no. / flight no. / bus service */
  service_no?: string;
  class_or_coach?: string;
  seats_available?: number;
  route?: RouteGeometry;
  /** Present for last-mile auto / mini-cab legs collected upfront */
  ride_task?: NammaYatriBookingTask;
  /** Cabin baggage limit in cm [L, W, H] for flights / trains (AR fit check) */
  cabin_bag_cm?: [number, number, number];
  /** Alternatives the user can swap in (same source as live search when connected) */
  alt_key?: string;
}
export interface HotelPhoto { url: string; room_code: string; caption?: string; /** same picture at smaller sizes: the app tries these in order if `url` fails to load */ fallbacks?: string[]; group?: "room" | "exterior" | "dining"; order?: number }
export interface StayLeg extends StepBase {
  type: "hotel_checkin";
  hotel_name: string;
  area?: string;
  stars?: number;
  rating?: number;
  nights: number;
  rooms: number;
  /** Hotelbeds rate key required for CheckRate → Book */
  rate_key?: string;
  room_name?: string;
  per_night: Inr;
  photos: HotelPhoto[];
  is_360_verified: boolean;
  panorama_url?: string;
  panorama_hotspots?: PanoHotspot[];
  amenities?: string[];
}
export interface PanoHotspot { id: string; yaw: number; pitch: number; label: string; target_panorama_url?: string }
export interface SightseeingStep extends StepBase {
  type: "sightseeing";
  category: "monument" | "nature" | "museum" | "temple" | "market" | "activity";
  photo_url?: string;
  ticket_required: boolean;
  /** Optional hosted AR model (.glb) and iOS (.usdz) for the landmark */
  ar_model_url?: string;
  ar_model_ios_url?: string;
  plan_b?: string;
}
export interface DiningStep extends StepBase {
  type: "dining";
  cuisine?: string;
  photo_url?: string;
}
export type TripStep = TransitLeg | StayLeg | SightseeingStep | DiningStep;

export interface TripAlternatives {
  /** keyed by TransitLeg.alt_key */
  transit: Record<string, TransitLeg[]>;
  stays: StayLeg[];
}
export interface TripTotals {
  /** Everything the traveller pays Tripzy upfront (incl. ride escrow + fee) */
  upfront_payable: Inr;
  subtotal: Inr;
  taxes: Inr;
  tripzy_fee: Inr;
  ride_escrow: Inr;
  lines: FareLine[];
}
export interface TripPlan {
  id: string;
  title: string;
  origin: { label: string; coords?: LatLng };
  destination: { label: string; coords?: LatLng };
  start_iso: string;
  end_iso: string;
  travellers: number;
  rooms: number;
  budget?: Inr;
  steps: TripStep[];
  alternatives: TripAlternatives;
  totals: TripTotals;
  generated_by: ProviderInfo;
  notes?: string[];
  version: number;
}

/* ------------------------------ REST API contracts ------------------------- */
export interface PlanRequest {
  prompt: string;
  language?: SpeechLang;
  origin?: string;
  destination?: string;
  start_date?: string;
  nights?: number;
  travellers?: number;
  budget?: Inr;
}
export type PlanResponse = { plan: TripPlan };

export type SpeechLang = "en-IN" | "hi-IN" | "kn-IN" | "ta-IN" | "te-IN";
export interface SttResponse { transcript: string; language: SpeechLang; model: "saaras:v4" | string }
/** "planner": calm, practical reading of plan details (default). "trailer": energetic travel-film narrator. */
export type VoiceStyle = "planner" | "trailer";
export interface TtsRequest { text: string; language: SpeechLang; speaker?: string; style?: VoiceStyle }
export interface TtsResponse { audio_url?: string; audio_base64?: string; mime: string; duration_sec?: number; /** which engine voiced it: "edge" (free) or "sarvam" */ provider?: string }

export interface HotelSearchRequest { destination: string; checkin: string; checkout: string; adults: number; rooms: number; budget_per_night?: Inr }
export interface HotelRoomRate {
  rate_key: string;
  room_code: string;
  room_name: string;
  board: string;
  net_per_night: Inr;
  taxes: FareLine[];
  total: Inr;
  cancellation_rules: CancellationRule[];
}
export interface HotelOffer {
  hotel_code: string;
  name: string;
  area?: string;
  stars?: number;
  rating?: number;
  coords?: LatLng;
  photos: HotelPhoto[];
  rates: HotelRoomRate[];
  is_360_verified: boolean;
  panorama_url?: string;
  source: "hotelbeds" | "tripzy_direct";
}
export interface HotelSearchResponse { offers: HotelOffer[]; provider: ProviderInfo }
export interface CheckRateRequest { rate_key: string }
export interface CheckRateResponse { rate_key: string; changed: boolean; total: Inr; taxes: FareLine[]; cancellation_rules: CancellationRule[]; provider: ProviderInfo }

export interface FlightSearchRequest { from: string; to: string; date: string; adults: number; cabin?: "economy" | "premium" | "business" }
export interface FlightSeat { seat: string; fee: Inr; kind: "standard" | "extra_legroom" | "exit_row"; available: boolean }
export interface BaggageOption { label: string; kg: number; fee: Inr }
export interface FlightOffer {
  offer_id: string;
  airline: string;
  flight_no: string;
  from_code: string;
  to_code: string;
  depart_iso: string;
  arrive_iso: string;
  duration_min: number;
  stops: number;
  cabin: string;
  fare: FareBreakdown;
  cabin_bag_cm: [number, number, number];
  cabin_bag_kg: number;
  checked_baggage: BaggageOption[];
  seats: FlightSeat[];
  refundable: boolean;
}
export interface FlightSearchResponse { offers: FlightOffer[]; provider: ProviderInfo }

export interface TrainSearchRequest { from: string; to: string; date: string; /** optional; fares are per passenger either way */ adults?: number }
export interface TrainClassAvailability { class_code: "SL" | "3A" | "2A" | "1A" | "CC" | "2S" | "3E" | string; status: string; fare: FareBreakdown }
export interface TrainResult {
  train_no: string; name: string; from_code: string; to_code: string;
  depart_iso: string; arrive_iso: string; duration_min: number; runs_on: string[];
  classes: TrainClassAvailability[];
}
export interface TrainSearchResponse { trains: TrainResult[]; provider: ProviderInfo }
export interface PnrStatus {
  pnr: string; train_no: string; train_name: string; journey_date: string; chart_prepared: boolean;
  passengers: { no: number; booking_status: string; current_status: string; coach?: string; berth?: string }[];
  provider: ProviderInfo;
}

export interface RouteRequest { from: LatLng | string; to: LatLng | string; mode: "drive" | "walk" | "transit" | "auto" }
export interface RouteResponse { route: RouteGeometry; from: { label: string; coords: LatLng }; to: { label: string; coords: LatLng }; provider: ProviderInfo }

export interface PaymentOrderRequest { plan_id: string; plan_version: number; amount: Inr; traveller: TravellerDetails; plan: TripPlan }
export interface PaymentOrderResponse { order_id: string; razorpay_key_id: string; amount_paise: number; currency: "INR"; receipt: string }
export interface PaymentVerifyRequest { order_id: string; razorpay_payment_id: string; razorpay_signature: string; plan_id: string }
export interface PaymentVerifyResponse { verified: boolean; booking_reference?: string; message?: string }
export interface TravellerDetails { name: string; phone: string; email: string }

export interface TrailerRenderRequest { plan: TripPlan; aspect: "9:16" | "16:9"; language: SpeechLang }
export interface TrailerRenderResponse { job_id: string; status: "queued" | "rendering" | "done" | "failed"; download_url?: string }

/** Error body every endpoint returns when its upstream provider has no credentials yet */
export interface ProviderPendingBody { error: "provider_pending"; provider: string; message: string }

/* Partner portal (/partner/upload) */
export interface PartnerRoomUpload { room_name: string; room_code: string; file_name: string; width: number; height: number; hotspots: PanoHotspot[] }
export interface PartnerSubmissionMeta {
  property_name: string; city: string; address: string; contact_name: string; contact_email: string; contact_phone: string; gstin?: string; rooms: PartnerRoomUpload[];
}
export interface PartnerSubmissionResponse { submission_id: string; status: "received" | "in_review" }

/** POST /api/plan with task:"generate" — server-side Gemini proxy for the in-app planner, agent chips, stays and transport suggestions. */
export type GeneratePurpose = "planner" | "agent" | "stays" | "transport" | "briefing";
export interface GenerateContent { role: "user" | "model"; parts: { text: string }[] }
export interface GenerateRequest { task: "generate"; purpose: GeneratePurpose; contents: GenerateContent[]; json?: boolean }
export interface GenerateResponse { text: string; model: string }
