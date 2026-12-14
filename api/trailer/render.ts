import { HttpError, handle, pendingResponse, readJson } from "../_lib/http.js";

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
