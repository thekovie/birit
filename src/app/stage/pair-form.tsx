"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { LogoMark } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, ApiError, newKey } from "@/lib/api-client";

const CODE = /^\d{6}$/;

function messageFor(error: unknown): string {
  if (error instanceof ApiError && error.status === 429) return "Too many tries — wait a minute";
  if (error instanceof ApiError && error.status === 422) return "That code didn’t work. Check the host’s phone.";
  return error instanceof Error ? error.message : "Something went wrong. Try again.";
}

/** One 6-digit field. A code in the URL fragment (from "Open stage on this device") is submitted at once and wiped from the address bar. */
export function PairForm() {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const sent = useRef(false);

  const submit = useCallback(
    async (value: string) => {
      if (!CODE.test(value)) return setError("Enter the 6-digit code from the host’s phone.");
      setBusy(true);
      setError(null);
      try {
        const { roomId } = await api<{ roomId: string }>("/api/stage/pair", { method: "POST", body: { code: value }, idempotencyKey: newKey() });
        router.push(`/stage/${roomId}`);
      } catch (e) {
        setError(messageFor(e));
        setBusy(false);
      }
    },
    [router],
  );

  useEffect(() => {
    const fromUrl = window.location.hash.slice(1);
    if (sent.current || !CODE.test(fromUrl)) return;
    sent.current = true;
    history.replaceState(null, "", window.location.pathname);
    void submit(fromUrl);
  }, [submit]);

  return (
    <main className="flex h-dvh flex-col items-center justify-center gap-[3vh] overflow-hidden px-6 text-center">
      <LogoMark className="size-[12vh]" />
      <h1 className="text-stage-hero leading-tight">Connect this screen to a party</h1>
      <form
        className="grid w-full max-w-[80vh] gap-[2vh]"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submit(code);
        }}
      >
        <Label htmlFor="stage-code" className="text-stage-bar">Enter the code from the host’s phone</Label>
        <Input id="stage-code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" autoCorrect="off" spellCheck={false} placeholder="000000" maxLength={6} aria-invalid={error ? true : undefined} aria-describedby={error ? "stage-code-error" : undefined} className="tabular min-h-[10vh] text-center text-stage-title tracking-[0.3em]" />
        {error ? <p id="stage-code-error" role="alert" className="text-balance text-stage-bar text-bad">{error}</p> : null}
        <Button type="submit" size="lg" disabled={busy} className="min-h-[9vh] text-(length:--text-stage-title)">
          {busy ? "Connecting…" : "Connect"}
        </Button>
      </form>
      <p className="max-w-[80vh] text-balance text-stage-bar text-fg-muted">Host: open the party, then Stage, then “Connect a stage”.</p>
    </main>
  );
}
