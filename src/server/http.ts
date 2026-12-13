import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z, ZodError } from "zod";
import { log } from "@/lib/logger";
import { resolveActor, wasRemoved } from "@/server/auth/actor";
import { credentialCookieName, stageCookieName } from "@/server/auth/credentials";
import { getDb } from "@/server/db/client";
import { AppError, notFound } from "@/server/errors";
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

/** Consistent error envelope for every route: known errors say what happened; unknown ones are logged, never leaked. */
export async function handle(run: () => Promise<Response>): Promise<Response> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof AppError) return fail(error.status, error.code, error.message, error.details);
    if (error instanceof ZodError) return fail(422, "INVALID", error.issues[0]?.message ?? "Check what you entered.");
    log.error("request failed", { error });
    return fail(500, "INTERNAL", "Something went wrong on our side. Try again in a moment.");
  }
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

async function actorFromCookie(roomId: string, cookieName: string, cookie: "phone" | "stage"): Promise<Actor> {
  const token = (await cookies()).get(cookieName)?.value;
  const actor = await resolveActor(getDb(), roomId, token, cookie);
  if (actor) return actor;
  if (await wasRemoved(getDb(), roomId, token)) throw new AppError(403, "REMOVED", "The host removed you from this party.");
  throw notFound();
}

/**
 * The caller's identity in this room, from their cookie. Strangers get "not found", not a hint the room exists.
 * A removed guest gets 403 REMOVED so their open screen can say so.
 */
export const requireActor = (roomId: string): Promise<Actor> => actorFromCookie(roomId, credentialCookieName(roomId), "phone");

/** The paired stage screen, from its own cookie only: a host or guest credential never passes. A replaced stage gets 403 REMOVED. */
export async function requireStage(roomId: string): Promise<Actor> {
  return actorFromCookie(roomId, stageCookieName(roomId), "stage");
}
