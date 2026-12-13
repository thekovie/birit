export type SwRoute = "static" | "navigate" | "shell" | "pass";
export interface SwRequest {
  method: string;
  mode: string;
  headers: { get(name: string): string | null };
}

// Stringified into the worker (src/server/service-worker.ts), so it must stay self-contained. Never cache /api/*
// or other origins (YouTube): only content-hashed assets and icons.
export function swRoute(url: URL, request: SwRequest, origin: string): SwRoute {
  const path = url.pathname;
  if (request.method !== "GET" || url.origin !== origin) return "pass";
  if (path.startsWith("/api/")) return "pass";
  if (request.headers.get("RSC") || url.searchParams.has("_rsc")) return "pass";
  if (path.startsWith("/_next/static/") || path === "/icon.svg" || path.startsWith("/pwa-icon/") || path.startsWith("/apple-icon")) return "static";
  if (request.mode !== "navigate") return "pass";
  return path === "/new" ? "shell" : "navigate";
}
