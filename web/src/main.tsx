// Global styles first: their @layer statement fixes the cascade order
// (reset < tokens < base < components < utilities) before any CSS Module loads.
import "./styles/index.css";
import "@fontsource/shrikhand/latin.css";
import "@fontsource/shrikhand/latin-ext.css";
import "@fontsource-variable/atkinson-hyperlegible-next/index.css";
import { StrictMode } from "react";
import { createRoot, hydrateRoot, type RootOptions } from "react-dom/client";
import { startPwa } from "./pwa";
import Root from "./Root";

const container = document.getElementById("root");
if (!container) throw new Error("Missing #root element in index.html");

const options: RootOptions = {
  onUncaughtError: (error) => {
    reportError(error);
  },
  onRecoverableError: (error) => {
    reportError(error);
  },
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

// Only "/" is prerendered (scripts/prerender.mjs); other paths and the dev server render from scratch.
if (container.hasChildNodes() && location.pathname === "/") hydrateRoot(container, app, options);
else {
  container.replaceChildren();
  createRoot(container, options).render(app);
}
