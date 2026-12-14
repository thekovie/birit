import { createHash, randomBytes, randomInt } from "node:crypto";
import { CODE_ALPHABET, JOIN_CODE_LENGTH, RECOVERY_CODE_LENGTH } from "@/lib/join-code";

/** 32 random bytes, URL-safe: the participant's secret, kept only in their HttpOnly cookie. */
export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

/** What the database stores instead of a token or code. Tokens are high-entropy, so a plain SHA-256 is enough. */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

const randomCode = (length: number) => Array.from({ length }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
export const randomJoinCode = () => randomCode(JOIN_CODE_LENGTH);
export const randomRecoveryCode = () => randomCode(RECOVERY_CODE_LENGTH);

const COOKIE_PREFIX = "birit_r_";
/** One cookie per room, so a phone can host one party and be a guest at another. */
export const credentialCookieName = (roomId: string) => `${COOKIE_PREFIX}${roomId}`;

const STAGE_COOKIE_PREFIX = "birit_s_";
/** The stage screen's own cookie: a stage opened in the host's browser must not overwrite the host's. */
export const stageCookieName = (roomId: string) => `${STAGE_COOKIE_PREFIX}${roomId}`;

export const CREDENTIAL_MAX_AGE_S = 60 * 60 * 24 * 7;

export function credentialCookieOptions(appUrl: string) {
  return {
    httpOnly: true,
    secure: appUrl.startsWith("https://"),
    sameSite: "lax" as const,
    path: "/",
    maxAge: CREDENTIAL_MAX_AGE_S,
  };
}
