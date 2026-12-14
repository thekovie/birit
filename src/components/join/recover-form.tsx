"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/api-client";
import { normalizeCode } from "@/lib/join-code";
import { saveRecoveryCode } from "@/lib/recovery";

/** "Already joined before?": a recovery code brings back your seat (and your host powers, if it was the host's code). */
export function RecoverForm({ roomId }: { roomId: string }) {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const done = await api<{ id: string; recoveryCode: string }>(`/api/rooms/${roomId}/recover`, { method: "POST", body: { code: normalizeCode(code) } });
      saveRecoveryCode(done.id, done.recoveryCode);
      router.push(`/p/${done.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "That code didn’t work. Try again.");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-3">
      <div className="grid gap-1.5">
        <Label htmlFor="recovery-code">Recovery code</Label>
        <Input id="recovery-code" value={code} onChange={(e) => setCode(e.target.value)} required autoCapitalize="characters" autoCorrect="off" spellCheck={false} autoComplete="off" enterKeyHint="go" placeholder="XXXX-XXXX" className="tabular tracking-widest uppercase" />
      </div>
      {error ? (
        <p role="alert" className="rounded-md bg-bad-wash px-3 py-2 text-sm text-bad">
          {error}
        </p>
      ) : null}
      <Button type="submit" variant="outline" disabled={busy || !code.trim()}>
        {busy ? "Checking…" : "Recover my seat"}
      </Button>
    </form>
  );
}
