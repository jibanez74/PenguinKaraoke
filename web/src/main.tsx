// Global styles first: their @layer statement fixes the cascade order
// (reset < tokens < base < components < utilities) before any CSS Module loads.
import "./styles/index.css";
// Self-hosted fonts: no third-party requests, works offline on a private network.
import "@fontsource/bowlby-one/400.css";
import "@fontsource-variable/dm-sans/index.css";
import { StrictMode } from "react";
import { createRoot, hydrateRoot, type RootOptions } from "react-dom/client";
import App from "./App";

const container = document.getElementById("root");
if (!container) throw new Error("Missing #root element in index.html");

// React 19 root error callbacks: errors reach the browser's error reporting
// (window "error" events, the console) instead of being swallowed.
const options: RootOptions = {
  onUncaughtError: (error) => {
    reportError(error);
  },
  onRecoverableError: (error) => {
    reportError(error);
  },
};

const app = (
  <StrictMode>
    <App />
  </StrictMode>
);

// Production builds ship prerendered HTML (scripts/prerender.mjs): hydrate it.
// The dev server serves an empty #root: render from scratch.
if (container.hasChildNodes()) hydrateRoot(container, app, options);
else createRoot(container, options).render(app);
