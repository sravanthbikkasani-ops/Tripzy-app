/** City / airport-name -> IATA code(s). Reference data for domestic India search; not prices. Multiple codes are comma separated (Google Flights accepts that). */
const MAP: Record<string, string> = {
  bengaluru: "BLR", bangalore: "BLR", mumbai: "BOM", bombay: "BOM", delhi: "DEL", "new delhi": "DEL", hyderabad: "HYD", chennai: "MAA", kolkata: "CCU", calcutta: "CCU",
  goa: "GOI,GOX", pune: "PNQ", ahmedabad: "AMD", jaipur: "JAI", kochi: "COK", cochin: "COK", thiruvananthapuram: "TRV", trivandrum: "TRV", lucknow: "LKO", varanasi: "VNS",
  udaipur: "UDR", jodhpur: "JDH", amritsar: "ATQ", chandigarh: "IXC", srinagar: "SXR", leh: "IXL", guwahati: "GAU", bhubaneswar: "BBI", visakhapatnam: "VTZ", vizag: "VTZ",
  coimbatore: "CJB", madurai: "IXM", mangaluru: "IXE", mangalore: "IXE", mysuru: "MYQ", mysore: "MYQ", tirupati: "TIR", vijayawada: "VGA", indore: "IDR", bhopal: "BHO", nagpur: "NAG",
  patna: "PAT", ranchi: "IXR", raipur: "RPR", dehradun: "DED", "port blair": "IXZ", agra: "AGR", kozhikode: "CCJ", calicut: "CCJ", hubballi: "HBX", hubli: "HBX", belagavi: "IXG", belgaum: "IXG",
  puducherry: "PNY", pondicherry: "PNY", bagdogra: "IXB", siliguri: "IXB", imphal: "IMF", agartala: "IXA", shirdi: "SAG", ayodhya: "AYJ", jammu: "IXJ", kullu: "KUU", manali: "KUU",
  shimla: "SLV", rajkot: "RAJ", surat: "STV", vadodara: "BDQ", nashik: "ISK", aurangabad: "IXU", tiruchirappalli: "TRZ", trichy: "TRZ", salem: "SXV", hampi: "VDY", gaya: "GAY", "bodh gaya": "GAY",
};
export const INDIA_CODES = new Set(Object.values(MAP).flatMap((v) => v.split(",")).concat(["IXD", "JLR", "KNU", "BEK", "GWL", "TEZ", "DIB", "DMU", "IXS", "IXR", "AJL", "SHL", "HJR", "ISK", "PBD", "BHJ", "BHU", "DIU", "KLH", "NDC", "SXR", "VGA", "CDP", "RJA", "HSR"]));

/** Accepts "Bengaluru, Karnataka", "Goa, India", "BLR", "Kempegowda International Airport"... */
export function toAirportCodes(place: string): string | null {
  const raw = place.trim(); if (/^[A-Za-z]{3}$/.test(raw)) return raw.toUpperCase();
  const first = raw.split(",")[0].toLowerCase().replace(/\b(international|domestic)?\s*airport\b/g, "").replace(/\(.*?\)/g, "").trim();
  if (MAP[first]) return MAP[first];
  const hit = Object.keys(MAP).find((k) => first.includes(k) || k.includes(first)); return hit && first.length >= 4 ? MAP[hit] : null;
}
