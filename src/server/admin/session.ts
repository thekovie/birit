import { timingSafeEqual } from "node:crypto";
import { and, eq, gt, lt } from "drizzle-orm";
import { cookies } from "next/headers";
import { getEnv } from "@/env";
import { credentialCookieOptions, hashToken, newToken } from "@/server/auth/credentials";
import { createTieredLimiter } from "@/server/auth/rate-limit";
import { getDb, type Db } from "@/server/db/client";
import { adminSessions } from "@/server/db/schema";
import { AppError } from "@/server/errors";
import { singleton } from "@/server/singleton";

export const ADMIN_COOKIE = "birit_admin";
const SESSION_MS = 8 * 60 * 60 * 1000;

const adminOff = () => new AppError(404, "NOT_FOUND", "This page doesn’t exist.");
const badToken = () => new AppError(401, "BAD_TOKEN", "That token didn’t work.");
const signedOut = () => new AppError(401, "UNAUTHORIZED", "Your session ended. Sign in again.");

/** The configured token; no token means no admin at all. */
export function configuredToken(): string {
  const token = getEnv().ADMIN_TOKEN;
  if (!token) throw adminOff();
  return token;
}

const limiter = () => singleton("admin-signin-limiter", () => createTieredLimiter({ limit: 5, windowMs: 60_000 }, { limit: 50, windowMs: 60_000 }));

/** Both sides are hashed first, so the comparison is constant-time whatever the lengths. */
function sameToken(given: string, expected: string): boolean {
  return timingSafeEqual(Buffer.from(hashToken(given)), Buffer.from(hashToken(expected)));
}

/** Checks the token, stores a hashed 8 h session and sets the cookie. Expired sessions are cleared on the way. */
export async function signIn(db: Db, token: string, ip: string): Promise<void> {
  const expected = configuredToken();
  if (!limiter().hit(ip).allowed) throw new AppError(429, "RATE_LIMITED", "Too many tries. Wait a minute and try again.");
  if (!sameToken(token, expected)) throw badToken();
  const session = newToken();
  await db.delete(adminSessions).where(lt(adminSessions.expiresAt, new Date()));
  await db.insert(adminSessions).values({ hash: hashToken(session), expiresAt: new Date(Date.now() + SESSION_MS) });
  (await cookies()).set(ADMIN_COOKIE, session, { ...credentialCookieOptions(getEnv().APP_URL), maxAge: SESSION_MS / 1000 });
}

export async function signOut(db: Db): Promise<void> {
  configuredToken();
  const jar = await cookies();
  const session = jar.get(ADMIN_COOKIE)?.value;
  if (session) await db.delete(adminSessions).where(eq(adminSessions.hash, hashToken(session)));
  jar.delete(ADMIN_COOKIE);
}

export const adminEnabled = () => Boolean(getEnv().ADMIN_TOKEN);

/** `expired`: there was a cookie but its session is gone or over, so the page can say so. */
export async function adminState(db: Db = getDb()): Promise<"in" | "out" | "expired"> {
  const session = (await cookies()).get(ADMIN_COOKIE)?.value;
  if (!session) return "out";
  const [live] = await db
    .select({ hash: adminSessions.hash })
    .from(adminSessions)
    .where(and(eq(adminSessions.hash, hashToken(session)), gt(adminSessions.expiresAt, new Date())));
  return live ? "in" : "expired";
}

/** Every admin route starts here: 404 when admin is off, 401 without a live session. */
export async function requireAdmin(db: Db = getDb()): Promise<void> {
  configuredToken();
  if ((await adminState(db)) !== "in") throw signedOut();
}
