import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z, ZodError } from "zod";
import { log } from "@/lib/logger";
import { removalReason, resolveActor, type RemovalReason } from "@/server/auth/actor";
import { credentialCookieName, stageCookieName } from "@/server/auth/credentials";
import { getDb } from "@/server/db/client";
import { AppError, notFound } from "@/server/errors";
import { isDraining, track } from "@/server/shutdown";
import type { Actor } from "@/lib/permissions";

/** Request bodies are tiny; anything bigger is refused before parsing. */
export const MAX_BODY_BYTES = 8 * 1024;
const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{8,100}$/;

export function ok<T>(data: T, status = 200): NextResponse {
  return NextResponse.json({ data }, { status, headers: { "Cache-Control": "no-store" } });
}

export function fail(status: number, code: string, message: string, details?: Record<string, unknown>): NextResponse {
  return NextResponse.json({ error: { code, message, ...(details ? { details } : {}) } }, { status, headers: { "Cache-Control": "no-store" } });
}

const QUIET_PATHS = /\/stage\/(heartbeat|position|ack)$/;
const ROOM_PATH = /^\/api\/rooms\/([^/]+)/;

/** One line per mutation: method, path, status, duration, room. Never bodies, headers or cookies. */
function logRequest(request: Request, status: number, started: number): void {
  // Quiet under vitest (NODE_ENV=test), where the route handlers are called thousands of times.
  if (request.method === "GET" || process.env.NODE_ENV === "test") return;
  const path = new URL(request.url).pathname;
  if (QUIET_PATHS.test(path)) return;
  log.info("request", { method: request.method, path, status, ms: Math.round(performance.now() - started), roomId: ROOM_PATH.exec(path)?.[1] });
}

async function runGuarded(run: () => Promise<Response>): Promise<Response> {
  if (isDraining()) {
    const response = fail(503, "DRAINING", "The server is restarting. Try again in a moment.");
    response.headers.set("Retry-After", "2");
    return response;
  }
  try {
    return await run();
  } catch (error) {
    if (error instanceof AppError) return fail(error.status, error.code, error.message, error.details);
    if (error instanceof ZodError) return fail(422, "INVALID", error.issues[0]?.message ?? "Check what you entered.");
    log.error("request failed", { error });
    return fail(500, "INTERNAL", "Something went wrong on our side. Try again in a moment.");
  }
}

/** Consistent error envelope for every route: known errors say what happened; unknown ones are logged, never leaked. Refuses with 503 while draining. */
export async function handle(request: Request, run: () => Promise<Response>): Promise<Response> {
  const started = performance.now();
  const response = await track(() => runGuarded(run));
  logRequest(request, response.status, started);
  return response;
}

/**
 * The body as text, read in pieces and abandoned as soon as it passes `limit` bytes, so a request without a
 * Content-Length (chunked) can't make the server hold more than the limit in memory.
 */
export async function readCapped(request: Request, limit: number): Promise<string> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => undefined);
      throw new AppError(413, "TOO_LARGE", "That request is too large.");
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

export async function readJson<S extends z.ZodType>(request: Request, schema: S, limit = MAX_BODY_BYTES): Promise<z.infer<S>> {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > limit) throw new AppError(413, "TOO_LARGE", "That request is too large.");
  const text = await readCapped(request, limit);
  let body: unknown;
  try {
    body = text === "" ? {} : JSON.parse(text);
  } catch {
    throw new AppError(400, "BAD_JSON", "The request could not be read.");
  }
  return schema.parse(body);
}

/** Every mutation carries a client-made key so a retry after a dropped connection is applied once. */
export function idempotencyKey(request: Request): string {
  const key = request.headers.get("idempotency-key") ?? "";
  if (!IDEMPOTENCY_KEY.test(key)) throw new AppError(400, "IDEMPOTENCY_KEY", "Missing or invalid Idempotency-Key header.");
  return key;
}

const REMOVED_MESSAGE: Record<RemovalReason, string> = {
  removed: "The host removed you from this party.",
  rejected: "The host didn’t let you in.",
  replaced: "Another screen took over as the stage.",
  disconnected: "The host disconnected this screen.",
};

async function actorFromCookie(roomId: string, cookieName: string, cookie: "phone" | "stage"): Promise<Actor> {
  const token = (await cookies()).get(cookieName)?.value;
  const actor = await resolveActor(getDb(), roomId, token, cookie);
  if (actor) return actor;
  const reason = await removalReason(getDb(), roomId, token);
  if (reason) throw new AppError(403, "REMOVED", REMOVED_MESSAGE[reason], { reason });
  throw notFound();
}

/**
 * The caller's identity in this room, from their cookie. Strangers get "not found", not a hint the room exists.
 * A removed guest gets 403 REMOVED with the reason, so their open screen can say why.
 */
export const requireActor = (roomId: string): Promise<Actor> => actorFromCookie(roomId, credentialCookieName(roomId), "phone");

/** The paired stage screen, from its own cookie only: a host or guest credential never passes. A replaced stage gets 403 REMOVED. */
export async function requireStage(roomId: string): Promise<Actor> {
  return actorFromCookie(roomId, stageCookieName(roomId), "stage");
}
