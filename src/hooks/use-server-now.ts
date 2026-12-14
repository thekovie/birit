"use client";

import { useEffect, useState } from "react";

/** The server's clock, ticking: `serverNow` is when the snapshot was built; this runs on from there with the local clock. */
export function useServerNow(serverNow: number, tickMs: number | null): number {
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    if (!tickMs) return;
    const at = Date.now();
    const timer = setInterval(() => setNow(serverNow + Date.now() - at), tickMs);
    return () => clearInterval(timer);
  }, [serverNow, tickMs]);
  return Math.max(now, serverNow);
}
