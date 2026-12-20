// Build-time prerender of the start screen; main.tsx hydrates it.
import { StrictMode } from "react";
import { prerender } from "react-dom/static";
import Root from "./Root";

export async function render(): Promise<string> {
  const { prelude } = await prerender(
    <StrictMode>
      <Root />
    </StrictMode>,
  );
  return new Response(prelude).text();
}
