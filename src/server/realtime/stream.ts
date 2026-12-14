import { eq } from "drizzle-orm";
import { log } from "@/lib/logger";
import type { Actor } from "@/lib/permissions";
import type { Db } from "@/server/db/client";
import { participants, rooms } from "@/server/db/schema";
import { eventsAfter, formatEvent } from "./events";
import { hub } from "./hub";

const HEARTBEAT_MS = 20_000;
const RETRY_MS = 3000;
/**
 * Streams end after this long; the browser reconnects at once with Last-Event-ID and misses nothing. This re-checks
 * the credential and the connection caps regularly and frees slots held by forgotten tabs.
 */
export const MAX_STREAM_MS = 15 * 60 * 1000;

/** False once the host has removed this guest (or the person is gone). */
async function stillIn(db: Db, participantId: string): Promise<boolean> {
  const [row] = await db.select({ removedAt: participants.removedAt }).from(participants).where(eq(participants.id, participantId));
  return Boolean(row) && !row.removedAt;
}

async function currentRevision(db: Db, roomId: string): Promise<number> {
  const [row] = await db.select({ revision: rooms.revision }).from(rooms).where(eq(rooms.id, roomId));
  return row?.revision ?? 0;
}

// Heartbeat every 20 s because proxies drop idle streams. Returns null when connection caps are reached.
export async function openEventStream(db: Db, actor: Actor, address: string, cursor: number | null, signal: AbortSignal): Promise<ReadableStream<Uint8Array> | null> {
  const isStage = actor.role === "STAGE";
  let last = cursor ?? (await currentRevision(db, actor.roomId));
  let flushing = false;
  let again = false;
  let closed = false;
  let push: (chunk: string) => void = () => {};
  let end: () => void = () => {};

  const flush = async () => {
    if (flushing) {
      again = true;
      return;
    }
    flushing = true;
    try {
      do {
        again = false;
        const replay = await eventsAfter(db, actor.roomId, last);
        if (replay.kind === "resync") {
          last = await currentRevision(db, actor.roomId);
          push(`id: ${last}\nevent: resync\ndata: {}\n\n`);
        } else {
          for (const event of replay.events) {
            // The stage only needs to know that something changed; it reads the stage snapshot, not payloads.
            push(formatEvent(isStage ? { ...event, payload: {} } : event));
            last = event.id;
            // Removed: they get this last event, then the revoke notice, and nothing after.
            if (event.type === "participant.removed" && event.payload.participantId === actor.participantId) {
              push(`event: session.revoked\ndata: ${JSON.stringify({ reason: event.payload.reason ?? "removed" })}\n\n`);
              end();
              return;
            }
          }
        }
      } while (again && !closed);
    } catch (error) {
      log.warn("event stream read failed", { error, roomId: actor.roomId });
    } finally {
      flushing = false;
    }
  };

  const unsubscribe = await hub().subscribe(actor.roomId, actor.participantId, address, {
    onChange: (revision) => {
      if (!(revision <= last)) void flush();
    },
    onClose: () => end(),
    // The stage hears a head count only, never who is here.
    onPresence: (connected) => push(`event: presence\ndata: ${JSON.stringify(isStage ? { count: connected.length } : { connected })}\n\n`),
  }, isStage);
  if (!unsubscribe) return null;

  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let lifetime: ReturnType<typeof setTimeout> | undefined;
  const cleanup = () => {
    if (closed) return;
    closed = true;
    unsubscribe();
    if (heartbeat) clearInterval(heartbeat);
    if (lifetime) clearTimeout(lifetime);
  };

  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      push = (chunk) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          cleanup();
        }
      };
      push(`retry: ${RETRY_MS}\n\n`);
      heartbeat = setInterval(() => {
        push(": ping\n\n");
        // Also re-read the log: if an earlier read failed (a database hiccup), nothing else would retry it.
        void flush();
        // The removal event ends the stream, but a resync can skip it: check directly too.
        void stillIn(db, actor.participantId).then(
          (inside) => {
            if (inside) return;
            push("event: session.revoked\ndata: {}\n\n");
            end();
          },
          () => {}, // a database hiccup: keep the stream, the next beat checks again
        );
      }, HEARTBEAT_MS);
      end = () => {
        cleanup();
        try {
          controller.close();
        } catch {
          // already closed
        }
      };
      // The client may have gone while we were subscribing: an already-aborted signal never fires "abort".
      if (signal.aborted) return end();
      signal.addEventListener("abort", end, { once: true });
      lifetime = setTimeout(() => end(), MAX_STREAM_MS);
      void flush();
    },
    cancel: cleanup,
  });
}
