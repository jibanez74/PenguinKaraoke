// Build-time prerender (React 19 static API): renders the start screen to HTML so
// search engines, link previews and slow phones see the real page before any JS runs.
// The browser then hydrates it (see main.tsx).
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
