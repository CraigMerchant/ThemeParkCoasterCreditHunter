import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The app calls the API directly (VITE_API_URL, default http://localhost:4000),
// and the API allows it with CORS, so no dev proxy is needed.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5174,
  },
});
