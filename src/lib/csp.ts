interface CspOptions {
  /** Fresh per request. Next adds it to its own scripts when it sees it in the request's CSP header. */
  nonce: string;
  isDev: boolean;
  /** Only upgrade to https when the app is actually served over it (plain http works for local trials). */
  isHttps: boolean;
  /** The stage page embeds the YouTube player; nothing else may load YouTube scripts or frames. */
  stage?: boolean;
}

// `strict-dynamic` lets nonce'd scripts load their chunks; the host list is for older browsers.
// Inline styles are allowed because React sets style attributes.
export function buildCsp({ nonce, isDev, isHttps, stage = false }: CspOptions): string {
  const youtubeScripts = stage ? " https://www.youtube.com/iframe_api https://www.youtube.com/s/player/" : "";
  const directives = [
    "default-src 'self'",
    // challenges.cloudflare.com: the Turnstile bot check on /new.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' https://challenges.cloudflare.com${youtubeScripts}${isDev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    // i.ytimg.com: YouTube thumbnails. data:/blob: for the invite QR code.
    "img-src 'self' data: blob: https://i.ytimg.com",
    "font-src 'self'",
    "connect-src 'self' https://challenges.cloudflare.com",
    `frame-src https://challenges.cloudflare.com${stage ? " https://www.youtube.com" : ""}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ];
  if (isHttps) directives.push("upgrade-insecure-requests");
  return directives.join("; ");
}
