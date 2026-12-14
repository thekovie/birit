"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, ApiError } from "@/lib/api-client";

export function SignInForm({ notice }: { notice?: string }) {
  const router = useRouter();
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/api/admin/session", { method: "POST", body: { token } });
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "That didn’t go through. Try again.");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-4">
      {notice ? <p className="text-ink-soft">{notice}</p> : null}
      <div className="grid gap-1.5">
        <Label htmlFor="admin-token">Admin token</Label>
        <Input id="admin-token" type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} required aria-invalid={error ? true : undefined} aria-describedby={error ? "admin-token-error" : undefined} />
      </div>
      <Button type="submit" disabled={busy || token === ""}>
        Sign in
      </Button>
      {error ? (
        <p id="admin-token-error" role="alert" className="text-bad">
          {error}
        </p>
      ) : null}
    </form>
  );
}
