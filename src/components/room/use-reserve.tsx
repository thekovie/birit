"use client";

import { Check } from "lucide-react";
import { useRef, useState } from "react";
import { useAttempt } from "@/hooks/use-attempt";
import type { Mutate } from "@/hooks/use-room";
import { ApiError } from "@/lib/api-client";
import { useToast } from "@/components/ui/toast";

export interface ReserveBody {
  videoId?: string;
  versionId?: string;
  performerId?: string;
  newPerformerName?: string;
  allowDuplicate?: boolean;
  contribute?: { title?: string; artist?: string; version?: string };
}
export interface Existing {
  id: string;
  title: string | null;
  performerName: string;
}
export type ReserveOutcome = { status: "ok" } | { status: "duplicate"; existing: Existing | null } /** `error` is null when a request was already in flight. */
  | { status: "error"; error: unknown };

/** Reserve one song: one request at a time, an Undo toast on success. The caller shows failures (a toast, or inline inside a sheet). */
export function useReserve(mutate: Mutate) {
  const send = useAttempt(mutate);
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  async function reserve(body: ReserveBody, label: string): Promise<ReserveOutcome> {
    if (inFlight.current) return { status: "error", error: null };
    inFlight.current = true;
    setBusy(true);
    try {
      const done = await send<{ id: string; position: number | null }>("/reservations", body);
      const where = done.position ? ` · #${done.position} in line` : "";
      toast.show(
        <span className="flex min-w-0 items-center gap-2">
          <Check className="size-4 shrink-0 text-ok" aria-hidden />
          <span className="truncate">{label}</span> <span className="shrink-0 whitespace-nowrap">reserved{where}</span>
        </span>,
        () => void mutate(`/reservations/${done.id}/cancel`).catch(toast.fail));
      return { status: "ok" };
    } catch (error) {
      if (error instanceof ApiError && error.code === "DUPLICATE") return { status: "duplicate", existing: (error.details?.existing as Existing | undefined) ?? null };
      return { status: "error", error };
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  return { reserve, busy };
}
