import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The React Compiler memoizes components and hooks automatically at build time,
// so the code doesn't need hand-written useMemo, useCallback or React.memo.
// During development the Go server runs on :8080 and Vite proxies the API to it.
export default defineConfig({
  plugins: [
    react({
      babel: {
        plugins: [["babel-plugin-react-compiler", {}]],
      },
    }),
  ],
  server: {
    port: 5173,
    proxy: { "/api": "http://localhost:8080" },
  },
});
