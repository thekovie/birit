"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { isJoinCode, normalizeCode } from "@/lib/join-code";

/** Manual code entry for people who can't scan: goes to the same page the invite link opens. */
export function CodeForm() {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const normal = normalizeCode(code);
    if (!isJoinCode(normal)) return setError("The party code has 6 letters and numbers.");
    router.push(`/i/${normal}`);
  }

  return (
    <form onSubmit={submit} className="grid gap-3" noValidate>
      <div className="grid gap-1.5">
        <Label htmlFor="party-code">Party code</Label>
        <Input id="party-code" value={code} onChange={(e) => setCode(e.target.value)} autoCapitalize="characters" autoCorrect="off" spellCheck={false} autoComplete="off" enterKeyHint="go" placeholder="ABC123" aria-invalid={error ? true : undefined} aria-describedby={error ? "party-code-error" : undefined} className="tabular tracking-widest uppercase" />
        {error ? (
          <p id="party-code-error" role="alert" className="text-sm text-bad">
            {error}
          </p>
        ) : null}
      </div>
      <Button type="submit" variant="outline">
        Join a party
      </Button>
    </form>
  );
}
