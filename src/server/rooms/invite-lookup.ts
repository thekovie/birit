import "server-only";
import { headers } from "next/headers";
import { cache } from "react";
import { isJoinCode, normalizeCode } from "@/lib/join-code";
import { clientIp } from "@/server/auth/client-ip";
import { createTieredLimiter } from "@/server/auth/rate-limit";
import { getDb } from "@/server/db/client";
import { singleton } from "@/server/singleton";
import { findInvite, type InviteInfo } from "./join";

const HOUR_MS = 60 * 60 * 1000;
// Only misses count, so a party on one Wi-Fi stays far below it; the global ceiling stops guessing spread
// across many addresses.
const missLimiter = singleton("invite-miss-limiter", () => createTieredLimiter({ limit: 40, windowMs: HOUR_MS }, { limit: 2000, windowMs: HOUR_MS }));

export type InviteLookup = { kind: "found"; invite: InviteInfo } | { kind: "missing" } | { kind: "limited" };

/** Look up an invite for a page, throttling guesses. Cached per request, so the page and its metadata count as one lookup. */
export const lookupInvite = cache(async (rawCode: string): Promise<InviteLookup> => {
  const key = clientIp(await headers());
  if (missLimiter.isLimited(key)) return { kind: "limited" };
  const code = normalizeCode(rawCode);
  const invite = isJoinCode(code) ? await findInvite(getDb(), code) : null;
  if (invite) return { kind: "found", invite };
  missLimiter.hit(key);
  return { kind: "missing" };
});
