// Global styles first: their @layer statement fixes the cascade order
// (reset < tokens < base < components < utilities) before any CSS Module loads.
import "./styles/index.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
