import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const API_TARGET = process.env.VITE_DEV_API_TARGET || "http://localhost:8787";
let warned = false;
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/api": {
        target: API_TARGET, changeOrigin: true,
        // When no local API is running (plain `vite`, no `vercel dev`), answer with the same "provider pending" 501 the app already understands instead of an unhandled
        // `AggregateError [ECONNREFUSED]` stack in the terminal. One short hint is printed, once.
        configure: (proxy) => {
          proxy.on("error", (_err, _req, res) => {
            if (!warned) { warned = true; console.warn(`\n[tripzy] No API server at ${API_TARGET}. Live prices, AI and voice use their built-in fallbacks. Run \`vercel dev\` (or set VITE_DEV_API_TARGET) for live data.\n`); }
            const r = res as import("node:http").ServerResponse | undefined;
            if (r && !r.headersSent && typeof r.writeHead === "function") { r.writeHead(501, { "Content-Type": "application/json" }); r.end(JSON.stringify({ error: "provider_pending", provider: "Local API", message: "The local API server is not running; using built-in fallbacks." })); }
          });
        },
      },
    },
  },
});
