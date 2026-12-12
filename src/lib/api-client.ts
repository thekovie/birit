/** Browser-side calls to Birit's API: one envelope, one error type. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** Extra data from the server, e.g. `{ existing }` on a 409 DUPLICATE. */
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
  /** No answer from the server at all (offline, dropped connection): safe to retry with the same key. */
  get isNetwork() {
    return this.status === 0;
  }
}

export function newKey(): string {
  return crypto.randomUUID();
}

export async function api<T>(path: string, init: { method?: string; body?: unknown; idempotencyKey?: string } = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: init.method ?? "GET",
      headers: {
        ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(init.idempotencyKey ? { "Idempotency-Key": init.idempotencyKey } : {}),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      cache: "no-store",
    });
  } catch {
    throw new ApiError(0, "NETWORK", "No connection. Check your data or Wi-Fi and try again.");
  }
  const body = (await response.json().catch(() => null)) as { data?: T; error?: { code: string; message: string; details?: Record<string, unknown> } } | null;
  if (!response.ok || body?.data === undefined) {
    throw new ApiError(response.status, body?.error?.code ?? "UNKNOWN", body?.error?.message ?? "Something went wrong. Try again.", body?.error?.details);
  }
  return body.data;
}
