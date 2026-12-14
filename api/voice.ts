import { HttpError, handle } from "./_lib/http.js";
import { POST as stt } from "./_lib/handlers/stt.js";
import { POST as tts } from "./_lib/handlers/tts.js";

/**
 * One Vercel Function for both voice endpoints (Hobby plan allows 12 functions).
 * Public URLs stay /api/stt and /api/tts via vercel.json rewrites -> /api/voice?type=stt|tts.
 * Dispatch uses ?type= first and falls back to the last URL path segment, so it works whether the runtime
 * reports the rewritten or the original URL. The request body is NOT read here; the chosen handler reads it once.
 */
export const POST = handle(async (req) => {
  const url = new URL(req.url);
  const type = url.searchParams.get("type") ?? url.pathname.split("/").filter(Boolean).pop();
  if (type === "stt") return stt(req);
  if (type === "tts") return tts(req);
  throw new HttpError(400, "Unknown voice endpoint. Use /api/stt or /api/tts.");
});
