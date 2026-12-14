"use client";

import { Check } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useToast } from "@/components/ui/toast";
import { api, ApiError } from "@/lib/api-client";

const FAILED = "That didn’t go through. Try again.";

/** One admin button press: busy while in flight, the toast on success, an inline line on failure. A finished row leaves the list when the page refreshes. */
export function useAdminAction() {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(path: string, body: unknown, done: string, method = "POST"): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      await api(path, { method, body });
      toast.show(
        <span className="flex items-center gap-2">
          <Check className="size-4 shrink-0 text-ok" aria-hidden />
          {done}
        </span>,
      );
      // Stay busy: the row disappears on refresh, so a second tap can't repeat the action.
      router.refresh();
    } catch (e) {
      const known = e instanceof ApiError && e.status >= 400 && e.status < 500;
      // Signed out or already handled by someone else: show the current truth.
      if (known && (e.status === 401 || e.status === 409)) router.refresh();
      setError(known ? e.message : FAILED);
      setBusy(false);
    }
  }
  return { run, busy, error };
}
