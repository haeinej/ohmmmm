import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import tailwindcss from "@tailwindcss/vite"
import { fileURLToPath } from "node:url"

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // In development, the ohm service (ohm-onboarding: `npm run dev` on 8787, or the account app's dev
  // server on 8788) answers the app's /xrpc, /api and /mcp requests, as it will on the same origin.
  server: {
    proxy: Object.fromEntries(["/xrpc", "/api", "/mcp"].map(path => [path, { target: process.env.OHM_SERVICE ?? "http://127.0.0.1:8787", changeOrigin: true }])),
  },
  resolve: {
    // Resolve the vault renderer's bare imports from the app, including in an app-only install.
    dedupe: ["yjs", "react", "react-dom", "markdown-it", "markdown-it-footnote"],
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
})
