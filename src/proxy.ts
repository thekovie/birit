import { NextResponse, type NextRequest } from "next/server";
import { buildCsp } from "@/lib/csp";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function nonce(): string {
  return Buffer.from(crypto.randomUUID()).toString("base64");
}

// Second CSRF layer after SameSite=Lax. The request's own origin is allowed for local trials on another port.
export function isSameOrigin(request: { headers: Pick<Headers, "get">; nextUrl: Pick<URL, "origin"> }, appUrl: string | undefined): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  const allowed = new Set([request.nextUrl.origin]);
  if (appUrl) allowed.add(new URL(appUrl).origin);
  return allowed.has(origin);
}

// Only /stage* pages may load the YouTube player; everywhere else its frame and script are blocked.
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (pathname.startsWith("/api/")) {
    if (!SAFE_METHODS.has(request.method) && !isSameOrigin(request, process.env.APP_URL)) {
      return NextResponse.json({ error: { code: "FORBIDDEN_ORIGIN", message: "This request did not come from Birit." } }, { status: 403 });
    }
    // API routes render no pages: drop any client-supplied nonce or CSP header, then pass through.
    const headers = new Headers(request.headers);
    headers.delete("x-nonce");
    headers.delete("content-security-policy");
    return NextResponse.next({ request: { headers } });
  }

  const scriptNonce = nonce();
  const csp = buildCsp({
    nonce: scriptNonce,
    isDev: process.env.NODE_ENV === "development",
    isHttps: (process.env.APP_URL ?? "").startsWith("https://"),
    stage: pathname.startsWith("/stage"),
  });
  const headers = new Headers(request.headers);
  headers.set("Content-Security-Policy", csp);
  headers.set("x-nonce", scriptNonce);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  // Everything except static files, generated icons and images, and the service worker (they carry no scripts).
  matcher: ["/((?!_next/static/|_next/image|favicon\\.ico$|icon\\.svg$|apple-icon$|pwa-icon/|sw\\.js$|(?:.*/)?opengraph-image$).*)"],
};
