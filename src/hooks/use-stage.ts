"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { revokedReason, type StreamState } from "@/hooks/use-room";
import { api, ApiError, newKey } from "@/lib/api-client";
import type { StageSnapshot } from "@/lib/snapshot";

const STREAM_RESTART_MS = 5000;
const REFRESH_RETRY_MS = 3000;
const POLL_WITHOUT_STREAM_MS = 10_000;

export type StageEnd = "replaced" | "disconnected" | "closed" | null;

const revokedEnd = (reason: unknown): StageEnd => (reason === "disconnected" ? "disconnected" : "replaced");

/**
 * The stage screen's view of the party: its own snapshot, refetched on every event (events carry no data), and the
 * offset between the server's clock and this screen's. Small on purpose; the phones' `useRoom` is not shared.
 */
export function useStage(roomId: string) {
  const [snapshot, setSnapshot] = useState<StageSnapshot | null>(null);
  const [offset, setOffset] = useState(0);
  const [stream, setStream] = useState<StreamState>("connecting");
  const [end, setEnd] = useState<StageEnd>(null);
  const [generation, setGeneration] = useState(0);
  const revision = useRef<number | null>(null);
  const busy = useRef(false);
  const again = useRef(false);
  const scheduleRef = useRef<() => void>(() => {});

  const refresh = useCallback(async () => {
    const next = await api<StageSnapshot>(`/api/rooms/${roomId}/stage/snapshot`);
    if (revision.current !== null && next.room.revision < revision.current) return;
    revision.current = next.room.revision;
    setOffset(next.serverNow - Date.now());
    setSnapshot(next);
    if (next.room.status === "CLOSED") setEnd("closed");
  }, [roomId]);

  const schedule = useCallback(async () => {
    if (busy.current) {
      again.current = true;
      return;
    }
    busy.current = true;
    let failed = false;
    try {
      do {
        again.current = false;
        failed = await refresh().then(
          () => false,
          (error: unknown) => {
            const status = error instanceof ApiError ? error.status : undefined;
            if (status === 403) setEnd(revokedEnd((error as ApiError).details?.reason));
            else if (status === 404) setEnd("closed");
            return true;
          },
        );
      } while (again.current && !failed);
    } finally {
      busy.current = false;
    }
    if (failed) setTimeout(() => scheduleRef.current(), REFRESH_RETRY_MS);
  }, [refresh]);
  useEffect(() => {
    scheduleRef.current = () => void schedule();
    void schedule();
  }, [schedule]);

  const ready = snapshot !== null;
  useEffect(() => {
    if (!ready || end) return;
    const source = new EventSource(`/api/rooms/${roomId}/stage/events?after=${revision.current ?? 0}`);
    let restart: ReturnType<typeof setTimeout> | undefined;
    source.addEventListener("change", () => void schedule());
    source.addEventListener("resync", () => void schedule());
    source.addEventListener("presence", (event) => {
      const { count } = JSON.parse((event as MessageEvent).data) as { count: number };
      setSnapshot((s) => (s ? { ...s, connected: count } : s));
    });
    source.addEventListener("session.revoked", (event) => {
      source.close();
      setEnd(revokedEnd(revokedReason((event as MessageEvent).data)));
    });
    source.onopen = () => {
      setStream("live");
      void schedule();
    };
    source.onerror = () => {
      setStream("reconnecting");
      if (source.readyState === EventSource.CLOSED) restart = setTimeout(() => setGeneration((g) => g + 1), STREAM_RESTART_MS);
    };
    return () => {
      source.close();
      if (restart) clearTimeout(restart);
    };
  }, [roomId, ready, end, schedule, generation]);

  useEffect(() => {
    if (stream === "live" || end) return;
    const timer = setInterval(() => void schedule(), POLL_WITHOUT_STREAM_MS);
    return () => clearInterval(timer);
  }, [stream, end, schedule]);

  /** A stage call (`start`, `report`, `ack`, ...). The snapshot follows through the event stream. */
  const post = useCallback(<T = unknown,>(path: string, body?: unknown) => api<T>(`/api/rooms/${roomId}/stage/${path}`, { method: "POST", body, idempotencyKey: newKey() }), [roomId]);

  return { snapshot, offset, stream, end, post, refresh: schedule };
}
