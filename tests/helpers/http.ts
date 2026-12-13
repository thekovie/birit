import { randomUUID } from "node:crypto";
import { state } from "./headers-mock";

/** One person's browser: its own cookie jar and its own address, calling route handlers directly. */
export class Browser {
  jar = new Map<string, string>();
  constructor(readonly ip = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`) {}

  async call<T = unknown>(
    // Route handlers each type their own params; the test passes whatever that route expects.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    handler: (request: Request, context: { params: Promise<any> }) => Promise<Response>,
    options: { method?: string; body?: unknown; params?: Record<string, string>; key?: string | null; query?: Record<string, string> } = {},
  ): Promise<{ status: number; data: T; error?: { code: string; message: string } }> {
    state.jar = this.jar;
    const method = options.method ?? "POST";
    const headers: Record<string, string> = { "x-forwarded-for": this.ip, "content-type": "application/json" };
    if (options.key !== null) headers["idempotency-key"] = options.key ?? randomUUID();
    const request = new Request(`http://localhost:3000/api/test${options.query ? `?${new URLSearchParams(options.query)}` : ""}`, { method, headers, body: method === "GET" ? undefined : JSON.stringify(options.body ?? {}) });
    const response = await handler(request, { params: Promise.resolve(options.params ?? {}) });
    const json = (await response.json()) as { data: T; error?: { code: string; message: string } };
    return { status: response.status, data: json.data, error: json.error };
  }

  cookieFor(roomId: string): string | undefined {
    return this.jar.get(`birit_r_${roomId}`);
  }

  stageCookieFor(roomId: string): string | undefined {
    return this.jar.get(`birit_s_${roomId}`);
  }
}
