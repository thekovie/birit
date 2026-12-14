import { z } from "zod";

const optional = z.string().trim().optional();

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z
    .string()
    .min(1)
    .refine((value) => /^postgres(ql)?:\/\//.test(value), "must be a postgres:// connection URL"),
  /** Public address: invite links, QR codes and the CSRF origin check are built from it. */
  APP_URL: z.url(),
  /** A room with no activity for this long expires (brief section 6). */
  ROOM_IDLE_HOURS: z.coerce.number().int().min(1).max(168).default(24),
  /** An expired room's data is deleted this many days later. */
  DELETE_AFTER_DAYS: z.coerce.number().int().min(1).max(90).default(7),
  /** New rooms per client address per hour. Raised only for the end-to-end suite, which starts many. */
  NEW_ROOMS_PER_HOUR: z.coerce.number().int().min(1).max(10_000).default(20),
  /** Joins per client address and room per 10 minutes: a whole party shares one public address. */
  JOINS_PER_10_MIN: z.coerce.number().int().min(1).max(10_000).default(60),
  /** Cloudflare Turnstile on room creation. Both unset: no check. */
  TURNSTILE_SITE_KEY: optional,
  TURNSTILE_SECRET_KEY: optional,
  /** Sign-in secret for /admin. Unset: the admin page and API do not exist (404). */
  ADMIN_TOKEN: z.string().trim().min(32, "must be at least 32 characters (openssl rand -hex 32)").optional(),
  /** `off` skips importing the bundled song catalog at start. */
  CATALOG_IMPORT: z.enum(["on", "off"]).default("on"),
});

export type Env = z.infer<typeof schema>;

/** An empty value (`APP_URL=` in a copied .env) means "not set", not "set to an empty string". */
function withoutEmpty(source: Record<string, string | undefined>): Record<string, string | undefined> {
  return Object.fromEntries(Object.entries(source).map(([key, value]) => [key, value === "" ? undefined : value]));
}

export function parseEnv(source: Record<string, string | undefined>): Env {
  const parsed = schema.safeParse(withoutEmpty(source));
  if (!parsed.success) throw new Error(`Invalid environment:\n${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("\n")}`);
  const env = parsed.data;
  if (env.NODE_ENV === "production") {
    const { protocol, hostname } = new URL(env.APP_URL);
    if (protocol !== "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(hostname)) {
      throw new Error("Invalid environment:\nAPP_URL must use https in production (plain http is only allowed for localhost)");
    }
  }
  return env;
}

let cached: Env | undefined;
/** Lazily validated process environment (server only). */
export function getEnv(): Env {
  return (cached ??= parseEnv(process.env));
}
