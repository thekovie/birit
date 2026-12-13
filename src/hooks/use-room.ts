"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, newKey } from "@/lib/api-client";
import type { RoomSnapshot } from "@/lib/snapshot";

const STREAM_RESTART_MS = 5000;
const STREAM_RESTART_MAX_MS = 60_000;
const REFRESH_RETRY_MS = 3000;
/** With no live stream the room is polled, so a phone behind a proxy that blocks SSE still sees the party. */
const POLL_WITHOUT_STREAM_MS = 10_000;

export type Mutate = ReturnType<typeof useRoom>["mutate"];
export type StreamState = "connecting" | "live" | "reconnecting";
/** Why this phone is out of the room: the host removed or turned them away. */
export type Revoked = "removed" | "rejected";

/** The reason on a `session.revoked` stream event, if it carries one. */
export function revokedReason(data: string): unknown {
  try {
    return (JSON.parse(data) as { reason?: unknown }).reason;
  } catch {
    return undefined;
  }
}

// Events are doorbells; the snapshot is the truth, so a missed event costs latency, never data.
// ponytail: refetches the whole snapshot per change; per-event patches if payloads grow.
export function useRoom(initial: RoomSnapshot) {
  const roomId = initial.room.id;
  const [snapshot, setSnapshot] = useState(initial);
  const revision = useRef(initial.room.revision);
  const [stream, setStream] = useState<StreamState>("connecting");
  const [generation, setGeneration] = useState(0);
  const [revoked, setRevoked] = useState<Revoked | null>(null);
  const restarts = useRef(0);

  const refresh = useCallback(async () => {
    const next = await api<RoomSnapshot>(`/api/rooms/${roomId}`);
    if (next.room.revision < revision.current) return;
    revision.current = next.room.revision;
    setSnapshot(next);
  }, [roomId]);

  // Many events can arrive at once: fetch once, then once more if something arrived meanwhile.
  const busy = useRef(false);
  const again = useRef(false);
  const scheduleRef = useRef<() => Promise<void>>(async () => {});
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
            if (error instanceof ApiError && (error.status === 403 || error.status === 404)) setRevoked(error.details?.reason === "rejected" ? "rejected" : "removed");
            return true;
          },
        );
      } while (again.current && !failed);
    } finally {
      busy.current = false;
    }
    // The event that asked for this fetch will not be replayed, so a failed fetch must retry on its own.
    if (failed) setTimeout(() => void scheduleRef.current(), REFRESH_RETRY_MS);
  }, [refresh]);
  useEffect(() => {
    scheduleRef.current = schedule;
  }, [schedule]);

  useEffect(() => {
    const source = new EventSource(`/api/rooms/${roomId}/events?after=${revision.current}`);
    let dropped = false;
    let restart: ReturnType<typeof setTimeout> | undefined;
    source.addEventListener("change", (event) => {
      if (Number((event as MessageEvent).lastEventId) > revision.current) void schedule();
    });
    source.addEventListener("resync", () => void schedule());
    source.addEventListener("presence", (event) => {
      const { connected } = JSON.parse((event as MessageEvent).data) as { connected: string[] };
      const here = new Set(connected);
      setSnapshot((s) => {
        const participants = s.participants.map((p) => ({ ...p, connected: here.has(p.id) }));
        return { ...s, participants, presence: participants.filter((p) => p.approval === "APPROVED" && p.connected).length };
      });
    });
    source.addEventListener("session.revoked", (event) => {
      source.close();
      setRevoked(revokedReason((event as MessageEvent).data) === "rejected" ? "rejected" : "removed");
    });
    source.onopen = () => {
      restarts.current = 0;
      setStream("live");
      // Back after a drop: make sure nothing was missed even if replay was partial.
      if (dropped) void schedule();
      dropped = false;
    };
    source.onerror = () => {
      dropped = true;
      setStream("reconnecting");
      if (source.readyState === EventSource.CLOSED) {
        // Refused outright (busy, gone, not allowed): back off instead of hammering the server.
        restart = setTimeout(() => setGeneration((g) => g + 1), Math.min(STREAM_RESTART_MS * 2 ** restarts.current, STREAM_RESTART_MAX_MS));
        restarts.current += 1;
      }
    };
    return () => {
      source.close();
      if (restart) clearTimeout(restart);
    };
  }, [roomId, schedule, generation]);

  useEffect(() => {
    if (stream === "live") return;
    const timer = setInterval(() => void schedule(), POLL_WITHOUT_STREAM_MS);
    return () => clearInterval(timer);
  }, [stream, schedule]);

  /**
   * One change, one idempotency key (pass `key` to retry the same attempt). The snapshot follows through the event
   * stream, or right away here. Resolves to the server's result.
   */
  const mutate = useCallback(
    async <T = unknown,>(path: string, body: unknown = {}, key: string = newKey()): Promise<T> => {
      const result = await api<T>(`/api/rooms/${roomId}${path}`, { method: "POST", body, idempotencyKey: key });
      await schedule();
      return result;
    },
    [roomId, schedule],
  );

  return { snapshot, stream, revoked, mutate };
}
