import { createRateLimiter } from "@/server/auth/rate-limit";
import { AppError } from "@/server/errors";
import type { Actor } from "@/lib/permissions";
import { singleton } from "@/server/singleton";

const MINUTE_MS = 60_000;
/** Far above any real use, low enough to stop a script. */
const mutationLimiter = singleton("mutation-limiter", () => createRateLimiter({ limit: 120, windowMs: MINUTE_MS }));
/** Full snapshots per participant: a phone asks for one after each change it hears about (coalesced). */
const readLimiter = singleton("snapshot-limiter", () => createRateLimiter({ limit: 120, windowMs: MINUTE_MS }));

export function limitMutations(actor: Actor): void {
  const { allowed, retryAfterMs } = mutationLimiter.hit(actor.participantId);
  if (!allowed) throw new AppError(429, "RATE_LIMITED", `Too many changes at once. Wait ${Math.ceil(retryAfterMs / 1000)} seconds.`);
}

export function limitReads(actor: Actor): void {
  const { allowed, retryAfterMs } = readLimiter.hit(actor.participantId);
  if (!allowed) throw new AppError(429, "RATE_LIMITED", `Too many refreshes. Wait ${Math.ceil(retryAfterMs / 1000)} seconds.`);
}
