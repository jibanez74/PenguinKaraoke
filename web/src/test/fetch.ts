import { vi } from "vitest";

export interface Call {
  url: string;
  init: RequestInit;
}

/** Replaces fetch for one test; `reply` answers each request. */
export function mockFetch(reply: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init: RequestInit = {}) => {
    const call = { url: input instanceof Request ? input.url : String(input), init };
    calls.push(call);
    return Promise.resolve(reply(call));
  });
  return calls;
}

export const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

export const offline = () => {
  vi.stubGlobal("fetch", () => Promise.reject(new TypeError("Failed to fetch")));
};
