/** Traveler check-in ID rules: flexible for domestic trips, Passport Number for international trips or foreign nationals. The ID is always optional at planning time (never blocks planning, preview or the video). */
export const DOMESTIC_ID_TYPES = ["Passport", "Driving Licence", "Voter ID", "Aadhaar"] as const;
export type DomesticIdType = (typeof DOMESTIC_ID_TYPES)[number];
export const NATIONALITIES = ["Indian", "Foreign national"] as const;

const FOREIGN = /\b(dubai|abu dhabi|sharjah|uae|emirates|singapore|malaysia|kuala lumpur|langkawi|thailand|bangkok|phuket|pattaya|krabi|bali|indonesia|jakarta|vietnam|hanoi|ho chi minh|cambodia|siem reap|laos|myanmar|sri lanka|colombo|kandy|maldives|male\b|nepal|kathmandu|pokhara|bhutan|thimphu|paro|bangladesh|dhaka|pakistan|china|beijing|shanghai|hong kong|macau|japan|tokyo|kyoto|osaka|korea|seoul|taiwan|taipei|philippines|manila|cebu|australia|sydney|melbourne|new zealand|auckland|fiji|usa|united states|new york|los angeles|san francisco|las vegas|canada|toronto|vancouver|mexico|brazil|argentina|peru|london|england|uk\b|united kingdom|scotland|ireland|dublin|paris|france|nice\b|germany|berlin|munich|italy|rome|venice|milan|florence|spain|madrid|barcelona|portugal|lisbon|switzerland|zurich|geneva|austria|vienna|netherlands|amsterdam|belgium|brussels|greece|athens|santorini|turkey|istanbul|cappadocia|egypt|cairo|morocco|marrakech|kenya|nairobi|tanzania|zanzibar|south africa|cape town|mauritius|seychelles|oman|muscat|qatar|doha|saudi|riyadh|jordan|amman|bahrain|kuwait|israel|russia|moscow|czech|prague|hungary|budapest|poland|iceland|norway|sweden|denmark|finland)\b/i;
const INDIA = /\b(india|andhra|arunachal|assam|bihar|chhattisgarh|goa|gujarat|haryana|himachal|jharkhand|karnataka|kerala|madhya pradesh|maharashtra|manipur|meghalaya|mizoram|nagaland|odisha|punjab|rajasthan|sikkim|tamil nadu|telangana|tripura|uttar pradesh|uttarakhand|west bengal|delhi|mumbai|bengaluru|bangalore|chennai|hyderabad|kolkata|jammu|kashmir|ladakh|puducherry|chandigarh|andaman)\b/i;
/** True when the destination is outside India. Anything that looks Indian, or that we cannot place, is treated as domestic. */
export const isInternationalDest = (dest: string): boolean => { const t = String(dest || ""); return !INDIA.test(t) && FOREIGN.test(t); };
export const isInternationalTraveler = (tripIntl: boolean, nationality?: string) => tripIntl || nationality === "Foreign national";
export const idLabel = (international: boolean, type?: string) => (international ? "Passport Number" : type ? `${type} number` : "ID number");
export const INTL_NOTE = "Passport and any applicable visa / entry details are required for international check-in. You can add them now or later.";

/** Empty is fine (optional). Otherwise the number must look right for its type. Returns an error message, or "". */
export function validateId(type: string, raw: string, international = false): string {
  const id = String(raw || "").replace(/[\s-]+/g, "").toUpperCase(); if (!id) return "";
  const t = international ? "Passport" : type;
  if (t === "Aadhaar") return /^\d{12}$/.test(id) ? "" : "Aadhaar must be 12 digits.";
  if (t === "Passport") return /^[A-Z0-9]{6,9}$/.test(id) ? "" : "enter a valid passport number (6 to 9 letters or digits).";
  if (t === "Driving Licence") return /^[A-Z0-9/]{8,20}$/.test(id) ? "" : "enter a valid driving licence number.";
  if (t === "Voter ID") return /^[A-Z0-9]{8,12}$/.test(id) ? "" : "enter a valid voter ID (EPIC) number.";
  return id.length >= 5 ? "" : "enter the ID number.";
}
