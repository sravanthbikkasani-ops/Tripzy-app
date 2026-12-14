import { HttpError, handle, pendingResponse, readJson } from "../_lib/http.js";
import { GET as media } from "../_lib/handlers/media.js";

/**
 * POST /api/trailer/render — MP4 export of the Trip Trailer.
 * Server-side Remotion rendering needs headless Chromium + ffmpeg and minutes of compute, which does not fit a Vercel Function.
 * Run it on Remotion Lambda (or your own worker) and replace this handler to enqueue the job. Until then the client shows
 * "MP4 export awaiting render service" and the in-app trailer keeps playing normally.
 */
export const POST = handle(async (req) => {
  const b = await readJson(req, 2_000_000);
  if (!b.plan || !["9:16", "16:9"].includes(String(b.aspect))) throw new HttpError(400, "plan and aspect (9:16 or 16:9) are required.");
  return pendingResponse("Trailer renderer", "MP4 export is awaiting a render service (Remotion Lambda or a worker). The trailer plays in the app.");
});

/** GET /api/trailer/render?action=media&city=… — public URL /api/media/360-and-photos (vercel.json rewrite): panoramas + photos for the in-browser film. Lives here so the project stays within 12 Vercel Functions. */
export const GET = handle(async (req) => {
  if (new URL(req.url).searchParams.get("action") !== "media") throw new HttpError(400, "Unknown trailer endpoint. Use /api/media/360-and-photos?city=…");
  return media(req);
});
