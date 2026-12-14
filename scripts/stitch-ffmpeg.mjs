#!/usr/bin/env node
/**
 * Optional, local only: turns the WebM that "Download video" records in the browser into an MP4 (H.264 + AAC) that plays everywhere.
 *   npm run film:mp4 -- ~/Downloads/trip-film.webm [out.mp4]
 * Needs the `ffmpeg` binary on your PATH. Vercel does not ship one, which is why the in-browser recorder (canvas + MediaRecorder) is the default export.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { basename, dirname, join } from "node:path";

const [input, outArg] = process.argv.slice(2);
if (!input) { console.error("Usage: npm run film:mp4 -- <input.webm> [output.mp4]"); process.exit(2); }
if (!existsSync(input)) { console.error(`File not found: ${input}`); process.exit(2); }
const probe = spawnSync("ffmpeg", ["-version"], { encoding: "utf8" });
if (probe.error || probe.status !== 0) { console.error("ffmpeg is not installed or not on PATH. Install it (https://ffmpeg.org/download.html) or keep the WebM, which plays in Chrome, Edge and Firefox."); process.exit(3); }
const out = outArg || join(dirname(input), `${basename(input).replace(/\.[^.]+$/, "")}.mp4`);
const r = spawnSync("ffmpeg", ["-y", "-i", input, "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", out], { stdio: "inherit" });
if (r.status !== 0) { console.error("ffmpeg failed."); process.exit(r.status ?? 1); }
console.log(`Wrote ${out}`);
