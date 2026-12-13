import { getEnv } from "@/env";
import { AppError } from "@/server/errors";
import { createRateLimiter, createTieredLimiter } from "@/server/auth/rate-limit";
import { singleton } from "@/server/singleton";

const HOUR_MS = 60 * 60 * 1000;
const TEN_MIN_MS = 10 * 60 * 1000;

type Hit = { allowed: boolean; retryAfterMs: number };
const minutes = (ms: number) => Math.max(1, Math.ceil(ms / 60000));

// Built on first use, not at import: the build has no runtime environment to read the limits from.
/** Generous for a party, tight for a script. */
const create = () => singleton("create-room-limiter", () => createTieredLimiter({ limit: getEnv().NEW_ROOMS_PER_HOUR, windowMs: HOUR_MS }, { limit: getEnv().NEW_ROOMS_PER_HOUR * 15, windowMs: HOUR_MS }));
// A party shares one address, so joins count per (address, room). The ceiling is per address, not instance-wide,
// because random room ids would let one script spend a shared ceiling and block every party.
const joinPerRoom = () => singleton("join-room-limiter", () => createRateLimiter({ limit: getEnv().JOINS_PER_10_MIN, windowMs: TEN_MIN_MS }));
const joinPerAddress = () => singleton("join-address-limiter", () => createRateLimiter({ limit: getEnv().JOINS_PER_10_MIN * 10, windowMs: TEN_MIN_MS }));
// Per (address, room) so guests on one party Wi-Fi don't share tries; the per-address ceiling bounds guessing
// across rooms (8-char codes make brute force hopeless anyway).
const recoverPerRoom = () => singleton("recover-room-limiter", () => createRateLimiter({ limit: 10, windowMs: HOUR_MS }));
const recoverPerAddress = () => singleton("recover-address-limiter", () => createRateLimiter({ limit: 100, windowMs: HOUR_MS }));

// A 6-digit code is guessable, so tries are scarce: per address a few a minute and a few dozen an hour, with a lower
// ceiling for everyone together (address rotation can't evict the shared counter).
const pairPerMinute = () => singleton("stage-pair-minute-limiter", () => createTieredLimiter({ limit: 10, windowMs: 60_000 }, { limit: 200, windowMs: 60_000 }));
const pairPerHour = () => singleton("stage-pair-hour-limiter", () => createRateLimiter({ limit: 30, windowMs: HOUR_MS }));

function check(hit: Hit, what: string): void {
  if (!hit.allowed) throw new AppError(429, "RATE_LIMITED", `Too many ${what} from this connection. Try again in ${minutes(hit.retryAfterMs)} minutes.`);
}

export const limitCreate = (ip: string) => check(create().hit(ip), "new parties");
export function limitJoin(ip: string, roomId: string): void {
  check(joinPerAddress().hit(ip), "joins");
  check(joinPerRoom().hit(`${ip}:${roomId}`), "joins to this party");
}
export function limitRecover(ip: string, roomId: string): void {
  check(recoverPerAddress().hit(ip), "recovery attempts");
  check(recoverPerRoom().hit(`${ip}:${roomId}`), "recovery attempts");
}
export function limitStagePair(ip: string): void {
  check(pairPerMinute().hit(ip), "tries");
  check(pairPerHour().hit(ip), "tries");
}
