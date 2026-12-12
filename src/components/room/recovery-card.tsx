"use client";

import { Check, Copy, X } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { formatRecoveryCode } from "@/lib/join-code";
import { dismissRecoveryCard, useRecoveryCardDismissed, useStoredRecoveryCode } from "@/lib/recovery";

/** The recovery code with a Copy button: used in the one-time card and again in the room menu. */
export function RecoveryCodeField({ code }: { code: string }) {
  const [copied, setCopied] = useState<"ok" | "failed" | null>(null);
  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied("ok");
    } catch {
      setCopied("failed");
    }
    setTimeout(() => setCopied(null), 2500);
  }
  return (
    <div>
      <div className="flex items-stretch gap-2">
        <p className="led flex min-h-11 min-w-0 flex-1 items-center justify-center rounded-xl border-[1.5px] border-input bg-night px-3 py-2 text-center text-xl whitespace-nowrap tracking-[0.12em] text-jeepney min-[360px]:text-2xl min-[360px]:tracking-[0.18em]">
          <span aria-hidden>{formatRecoveryCode(code)}</span>
          <span className="sr-only">Recovery code {code.split("").join(" ")}</span>
        </p>
        <Button variant="outline" onClick={copy}>
          {copied === "ok" ? <Check className="size-5" aria-hidden /> : <Copy className="size-5" aria-hidden />}
          {copied === "ok" ? "Copied" : "Copy"}
        </Button>
      </div>
      <p role="status" className={copied === "failed" ? "mt-1 min-h-5 text-sm text-bad" : "mt-1 min-h-5 text-sm text-ok"}>
        {copied === "failed" ? "Couldn’t copy. Write the code down." : copied === "ok" ? "Code copied." : ""}
      </p>
    </div>
  );
}

/**
 * Shown once, right after you join or create: your recovery code. If you lose this phone or clear its data, it is the
 * only way back into your seat. The room menu shows it again.
 */
export function RecoveryCard({ roomId }: { roomId: string }) {
  const code = useStoredRecoveryCode(roomId);
  const gone = useRecoveryCardDismissed(roomId);
  if (gone || !code) return null;
  return (
    <section aria-labelledby="recovery-title" className="rounded-lg border border-jeepney/60 bg-panel p-4 shadow-card">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="recovery-title" className="text-xl">Save your recovery code</h2>
          <p className="mt-1 text-sm text-ink-soft">If you lose this phone or clear its data, this code gets you back in as you. Keep it somewhere safe.</p>
        </div>
        <button type="button" aria-label="Dismiss" onClick={() => dismissRecoveryCard(roomId)} className="-mt-1 -mr-1 inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full hover:bg-ink/10">
          <X className="size-5" aria-hidden />
        </button>
      </div>
      <div className="mt-3">
        <RecoveryCodeField code={code} />
      </div>
    </section>
  );
}
