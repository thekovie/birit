"use client";

import { Check, UserMinus } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { SnapshotPerson } from "@/lib/snapshot";
import { cn } from "@/lib/utils";

const revealConfirm = (el: HTMLDivElement | null) => el?.scrollIntoView({ block: "nearest", behavior: "smooth" });

/** Everyone in the party with a live dot. The host can let waiting guests in and remove people. */
export function PeopleList({ people, meId, isHost, mutate }: { people: SnapshotPerson[]; meId: string; isHost: boolean; mutate: (path: string) => Promise<void> }) {
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [newCode, setNewCode] = useState(true);
  const [busy, setBusy] = useState(false);
  async function run(...paths: string[]) {
    setError(null);
    setBusy(true);
    try {
      for (const path of paths) await mutate(path);
      setConfirming(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn’t work. Try again.");
    } finally {
      setBusy(false);
    }
  }
  function askRemove(id: string) {
    setNewCode(true);
    setConfirming(id);
  }
  return (
    <section aria-labelledby="people-title">
      <h2 id="people-title" className="text-xl">
        People
      </h2>
      <ul className="mt-2 grid gap-2">
        {people.map((p) => (
          <li key={p.id} className="rounded-lg bg-panel px-4 py-2">
            <div className="flex min-h-10 items-center gap-3">
            <span aria-hidden className={cn("size-2.5 shrink-0 rounded-full", p.connected ? "bg-ok" : "bg-input")} />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold">
                {p.name}
                {p.id === meId ? <span className="font-normal text-ink-soft"> (you)</span> : null}
              </span>
              <span className="block text-sm text-ink-soft">
                {p.role === "HOST" ? "Host" : p.approval === "PENDING" ? "Waiting to be let in" : p.connected ? "Here now" : p.hasPhone ? "Away" : "No phone"}
              </span>
            </span>
            {isHost && p.role === "GUEST" ? (
              <span className="flex shrink-0 gap-1">
                {p.approval === "PENDING" ? (
                  <Button size="icon" variant="outline" aria-label={`Let ${p.name} in`} onClick={() => run(`/participants/${p.id}/approve`)}>
                    <Check className="size-5" aria-hidden />
                  </Button>
                ) : null}
                <Button size="icon" variant="danger" aria-label={`Remove ${p.name}`} aria-expanded={confirming === p.id} onClick={() => askRemove(p.id)}>
                  <UserMinus className="size-5" aria-hidden />
                </Button>
              </span>
            ) : null}
            </div>
            {confirming === p.id ? (
              <div ref={revealConfirm} role="group" aria-label={`Remove ${p.name}?`} className="mt-2 grid scroll-mb-4 gap-2 border-t border-rule pt-3">
                <p className="font-semibold">Remove {p.name} from the party?</p>
                <label className="flex min-h-11 items-center gap-3 text-sm">
                  <input type="checkbox" checked={newCode} onChange={(e) => setNewCode(e.target.checked)} className="size-5 shrink-0 accent-magenta" />
                  <span>Also make a new invite code, so they can’t rejoin with the old QR or link</span>
                </label>
                <div className="flex flex-wrap justify-end gap-2">
                  <Button variant="ghost" onClick={() => setConfirming(null)} disabled={busy}>
                    Keep
                  </Button>
                  <Button variant="danger" disabled={busy} onClick={() => run(`/participants/${p.id}/remove`, ...(newCode ? ["/invite/regenerate"] : []))}>
                    {busy ? "Removing…" : "Remove"}
                  </Button>
                </div>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      {error ? (
        <p role="alert" className="mt-2 text-sm text-bad">
          {error}
        </p>
      ) : null}
    </section>
  );
}
