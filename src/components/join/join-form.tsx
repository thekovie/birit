"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, newKey } from "@/lib/api-client";
import { saveRecoveryCode } from "@/lib/recovery";

/** Join with a name. Duplicate names are fine: the person is their device, not their name. */
export function JoinForm({ roomId, code, disabled }: { roomId: string; code: string; disabled?: boolean }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [key] = useState(newKey);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const joined = await api<{ id: string; recoveryCode: string }>(`/api/rooms/${roomId}/join`, { method: "POST", idempotencyKey: key, body: { code, name } });
      saveRecoveryCode(joined.id, joined.recoveryCode);
      router.push(`/p/${joined.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn’t join. Try again.");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-4">
      <div className="grid gap-1.5">
        <Label htmlFor="guest-name">Your name</Label>
        <Input id="guest-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={30} required autoComplete="nickname" enterKeyHint="go" placeholder="Kuya Ben" disabled={disabled} />
      </div>
      {error ? (
        <p role="alert" className="rounded-lg bg-bad-wash px-3 py-2 text-sm text-bad">
          {error}
        </p>
      ) : null}
      <Button type="submit" size="lg" disabled={busy || disabled || !name.trim()}>
        {busy ? "Joining…" : "Join"}
      </Button>
    </form>
  );
}
