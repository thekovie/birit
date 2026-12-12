"use client";

import { CloudOff, RefreshCw, Wifi } from "lucide-react";
import { useEffect, useState } from "react";
import { connectionMessage, connectionState, type ConnectionState } from "@/lib/connection";
import { cn } from "@/lib/utils";
import type { StreamState } from "@/hooks/use-room";

/** How long the live connection may be down before we say so (network switches cause short drops). */
const DOWN_GRACE_MS = 4000;
const BACK_MS = 2500;

/** Says when this phone loses its connection, and when it is back. Never grabs focus; read out politely once per change. */
export function ConnectionPill({ online, stream }: { online: boolean; stream: StreamState }) {
  const [downLong, setDownLong] = useState(false);
  useEffect(() => {
    if (stream !== "reconnecting") return;
    const timer = setTimeout(() => setDownLong(true), DOWN_GRACE_MS);
    return () => {
      clearTimeout(timer);
      setDownLong(false);
    };
  }, [stream]);

  const state = connectionState(online, downLong && stream === "reconnecting");
  // "Back online" for a moment after any trouble (React's previous-value pattern, compared during render).
  const [last, setLast] = useState<ConnectionState>(state);
  const [back, setBack] = useState(false);
  if (state !== last) {
    setLast(state);
    setBack(state === "ok");
  }
  useEffect(() => {
    if (!back) return;
    const timer = setTimeout(() => setBack(false), BACK_MS);
    return () => clearTimeout(timer);
  }, [back]);

  const shown: ConnectionState | "back" | null = state !== "ok" ? state : back ? "back" : null;
  const Icon = shown === "offline" ? CloudOff : shown === "reconnecting" ? RefreshCw : Wifi;
  return (
    <div role="status" aria-live="polite" className="flex justify-center">
      {shown ? (
        <p data-connection={shown} className={cn("inline-flex max-w-full items-center gap-2 rounded-2xl px-3.5 py-1.5 text-sm leading-snug shadow-card", shown === "back" ? "bg-ok-wash text-ok" : "bg-jeepney text-on-jeepney")}>
          <Icon className={cn("size-4 shrink-0", shown === "reconnecting" && "motion-safe:animate-spin")} aria-hidden />
          <span>{connectionMessage(shown)}</span>
        </p>
      ) : null}
    </div>
  );
}
