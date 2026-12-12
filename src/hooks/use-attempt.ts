"use client";

import { useCallback, useRef } from "react";
import { ApiError, newKey } from "@/lib/api-client";
import type { Mutate } from "@/hooks/use-room";

/**
 * `mutate` with one idempotency key per attempt: sending the same thing again (a double tap, a retry after the
 * connection dropped) reuses the key, so the server does it once. Changed inputs or a real answer start a new attempt.
 */
export function useAttempt(mutate: Mutate) {
  const last = useRef<{ sig: string; key: string } | null>(null);
  return useCallback(
    async <T,>(path: string, body: unknown): Promise<T> => {
      const sig = path + JSON.stringify(body);
      if (last.current?.sig !== sig) last.current = { sig, key: newKey() };
      try {
        const result = await mutate<T>(path, body, last.current.key);
        last.current = null;
        return result;
      } catch (error) {
        if (!(error instanceof ApiError && error.isNetwork)) last.current = null;
        throw error;
      }
    },
    [mutate],
  );
}
