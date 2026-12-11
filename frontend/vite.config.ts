import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// All /api requests are forwarded to the C backend (DRS_API overrides the default port 8080).
declare const process: { env: Record<string, string | undefined> };   // Node global (no @types/node needed)
const API = process.env.DRS_API ?? "http://127.0.0.1:8080";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: { chunkSizeWarningLimit: 1100 }, // three.js map chunk is lazy-loaded
  server: {
    port: 5173,
    proxy: { "/api": { target: API, changeOrigin: true } },
  },
  preview: {
    proxy: { "/api": { target: API, changeOrigin: true } },
  },
});
