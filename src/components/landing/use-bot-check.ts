"use client";

import { useEffect, useRef, useState } from "react";

declare global {
  interface Window {
    turnstile?: {
      render: (el: HTMLElement, options: Record<string, unknown>) => string;
      reset: (id?: string) => void;
      remove: (id?: string) => void;
    };
  }
}

const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const SCRIPT_TIMEOUT_MS = 15_000;

function loadScript(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${SCRIPT}"]`);
    const script = existing ?? Object.assign(document.createElement("script"), { src: SCRIPT, async: true });
    script.addEventListener("load", () => resolve(), { once: true });
    script.addEventListener("error", () => reject(new Error("Turnstile failed to load")), { once: true });
    if (!existing) document.head.append(script);
  });
}

/**
 * The bot check before a room exists. With a site key, Turnstile renders into `box` (it stays invisible unless it needs
 * the person) and `token()` resolves with a fresh token; with no key (dev), it resolves with undefined at once.
 */
export function useBotCheck(siteKey: string | undefined) {
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);
  const waiting = useRef<{ resolve: (token: string | undefined) => void; reject: (error: Error) => void } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!siteKey) return;
    let cancelled = false;
    const timer = setTimeout(() => !cancelled && !widget.current && setError("The security check didn’t load. It may be blocked by your connection or a content blocker."), SCRIPT_TIMEOUT_MS);
    loadScript()
      .then(() => {
        if (cancelled || !box.current || !window.turnstile) return;
        widget.current = window.turnstile.render(box.current, {
          sitekey: siteKey,
          action: "create-room",
          appearance: "interaction-only",
          callback: (token: string) => {
            waiting.current?.resolve(token);
            waiting.current = null;
          },
          "error-callback": () => waiting.current?.reject(new Error("The quick check couldn’t finish. Try again.")),
          "timeout-callback": () => waiting.current?.reject(new Error("The check timed out. Try again.")),
          "expired-callback": () => undefined,
        });
        setError(null);
      })
      .catch(() => !cancelled && setError("The security check didn’t load. It may be blocked by your connection or a content blocker."));
    return () => {
      cancelled = true;
      clearTimeout(timer);
      if (widget.current) window.turnstile?.remove(widget.current);
      widget.current = null;
    };
  }, [siteKey]);

  /** A token for one create attempt: the widget is reset first so a used token is never sent twice. */
  async function token(): Promise<string | undefined> {
    if (!siteKey) return undefined;
    // Tapping Start before the script has loaded waits for it instead of failing.
    const deadline = Date.now() + SCRIPT_TIMEOUT_MS;
    while (!widget.current && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
    if (!widget.current || !window.turnstile) throw new Error(error ?? "The security check didn’t load. Try again.");
    return new Promise((resolve, reject) => {
      waiting.current = { resolve, reject };
      window.turnstile?.reset(widget.current ?? undefined);
    });
  }

  return { box, token, error };
}
