import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// During development the Go server runs on :8080 and Vite proxies the API to it.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { "/api": "http://localhost:8080" },
  },
});
