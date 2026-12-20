// Global styles first: their @layer statement fixes the cascade order
// (reset < tokens < base < components < utilities) before any CSS Module loads.
import "./styles/index.css";
// Self-hosted fonts: no third-party requests, works offline on a private network.
import "@fontsource/shrikhand/latin.css";
import "@fontsource/shrikhand/latin-ext.css";
import "@fontsource-variable/atkinson-hyperlegible-next/index.css";
import { StrictMode } from "react";
import { createRoot, hydrateRoot, type RootOptions } from "react-dom/client";
import { startPwa } from "./pwa";
import Root from "./Root";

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
  // Errors an error boundary caught and showed as the error page.
  onCaughtError: (error) => {
    reportError(error);
  },
};

startPwa();

const app = (
  <StrictMode>
    <Root />
  </StrictMode>
);

// Production builds ship the home page prerendered (scripts/prerender.mjs): hydrate
// it there. Other paths (/room/…, /local) and the dev server render from scratch.
if (container.hasChildNodes() && location.pathname === "/") hydrateRoot(container, app, options);
else {
  container.replaceChildren();
  createRoot(container, options).render(app);
}
