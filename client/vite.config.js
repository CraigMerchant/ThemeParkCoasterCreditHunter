import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// In dev, /api and /health are forwarded to the Express API on port 4000.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5174,
    proxy: {
      "/api": "http://127.0.0.1:4000",
      "/health": "http://127.0.0.1:4000",
    },
  },
});
