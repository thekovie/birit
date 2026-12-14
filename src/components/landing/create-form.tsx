"use client";

import { ChevronDown } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, ApiError, newKey } from "@/lib/api-client";
import { saveRecoveryCode } from "@/lib/recovery";
import { useBotCheck } from "./use-bot-check";

const NAME_MAX = 30;

export function CreateForm({ siteKey }: { siteKey?: string }) {
  const router = useRouter();
  const [hostName, setHostName] = useState("");
  const [roomName, setRoomName] = useState("");
  const [fair, setFair] = useState(true);
  const [maxPendingText, setMaxPendingText] = useState("3");
  const maxPending = Math.min(10, Math.max(1, Math.trunc(Number(maxPendingText)) || 3));
  const [approval, setApproval] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One key per attempt that is retried unchanged: a lost response never makes a second party.
  const [key] = useState(newKey);
  const { box, token, error: botError } = useBotCheck(siteKey);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const turnstileToken = await token();
      const created = await api<{ id: string; recoveryCode: string }>("/api/rooms", {
        method: "POST",
        idempotencyKey: key,
        body: { hostName, roomName, turnstileToken, settings: { queueMode: fair ? "fair" : "fifo", maxPending, guestApproval: approval } },
      });
      saveRecoveryCode(created.id, created.recoveryCode);
      router.push(`/p/${created.id}`);
    } catch (e) {
      setError(e instanceof ApiError || e instanceof Error ? e.message : "Couldn’t start the party. Try again.");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-4">
      <div className="grid gap-1.5">
        <Label htmlFor="host-name">Your name</Label>
        <Input id="host-name" value={hostName} onChange={(e) => setHostName(e.target.value)} maxLength={NAME_MAX} required autoComplete="nickname" enterKeyHint="next" placeholder="Ate Joy" />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="room-name">
          Party name <span className="font-normal text-fg-muted">(optional)</span>
        </Label>
        <Input id="room-name" value={roomName} onChange={(e) => setRoomName(e.target.value)} maxLength={NAME_MAX} enterKeyHint="done" placeholder={hostName.trim() ? `${hostName.trim()}’s Party` : "Joy’s Party"} />
      </div>
      <details className="group rounded-md border border-line bg-surface">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-4 font-semibold [&::-webkit-details-marker]:hidden">
          Advanced settings
          <ChevronDown className="size-5 transition-transform group-open:rotate-180" aria-hidden />
        </summary>
        <div className="grid gap-4 border-t border-line px-4 py-4">
          <label className="flex min-h-11 items-center justify-between gap-3">
            <span>
              <span className="block font-semibold">Fair rotation</span>
              <span className="block text-sm text-fg-muted">Everyone gets a turn before anyone sings twice.</span>
            </span>
            <input type="checkbox" checked={fair} onChange={(e) => setFair(e.target.checked)} className="size-6 shrink-0 accent-primary" />
          </label>
          <div className="grid gap-1.5">
            <Label htmlFor="max-pending">Max reservations per person</Label>
            <Input id="max-pending" type="number" inputMode="numeric" min={1} max={10} value={maxPendingText} onChange={(e) => setMaxPendingText(e.target.value)} onBlur={() => setMaxPendingText(String(maxPending))} className="w-24" />
          </div>
          <label className="flex min-h-11 items-center justify-between gap-3">
            <span>
              <span className="block font-semibold">Approve guests</span>
              <span className="block text-sm text-fg-muted">You let each person in before they can see the party.</span>
            </span>
            <input type="checkbox" checked={approval} onChange={(e) => setApproval(e.target.checked)} className="size-6 shrink-0 accent-primary" />
          </label>
        </div>
      </details>
      <div ref={box} />
      {error ? (
        <p role="alert" className="rounded-md bg-bad-wash px-3 py-2 text-sm text-bad">
          {error}
        </p>
      ) : null}
      {botError && !error ? <p className="text-sm text-bad">{botError}</p> : null}
      <Button type="submit" size="lg" disabled={busy || !hostName.trim()}>
        {busy ? "Starting…" : "Start the party"}
      </Button>
    </form>
  );
}
