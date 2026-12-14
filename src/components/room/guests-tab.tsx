"use client";

import { Check, Lock, LockOpen, MoreHorizontal, Search, X } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import type { Mutate } from "@/hooks/use-room";
import type { RoomSnapshot, SnapshotPerson } from "@/lib/snapshot";
import { cn } from "@/lib/utils";

const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
const songs = (n: number) => (n ? `${n} ${n === 1 ? "reservation" : "reservations"}` : "No reservations");
const revealConfirm = (el: HTMLDivElement | null) => el?.scrollIntoView({ block: "nearest", behavior: "smooth" });

function detail(p: SnapshotPerson) {
  const away = p.role !== "HOST" && p.hasPhone && !p.connected;
  return [p.role === "HOST" ? "Host" : away ? "Away" : null, songs(p.activeSongs ?? 0)].filter(Boolean).join(" · ");
}

function ConfirmCodeGroup({ title, action, busyLabel, busy, newCode, setNewCode, onCancel, onConfirm }: {
  title: string;
  action: string;
  busyLabel: string;
  busy: boolean;
  newCode: boolean;
  setNewCode: (v: boolean) => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div ref={revealConfirm} role="group" aria-label={title} className="mt-2 grid scroll-mb-4 gap-2 border-t border-rule pt-3">
      <p className="font-semibold">{title}</p>
      <label className="flex min-h-11 items-center gap-3 text-sm">
        <input type="checkbox" checked={newCode} onChange={(e) => setNewCode(e.target.checked)} className="size-5 shrink-0 accent-magenta" />
        <span>Also make a new invite code, so they can’t rejoin with the old QR or link</span>
      </label>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" onClick={onCancel} disabled={busy}>
          Keep
        </Button>
        <Button variant="danger" disabled={busy} onClick={onConfirm}>
          {busy ? busyLabel : action}
        </Button>
      </div>
    </div>
  );
}

/** Host only: let people in or turn them away, see who's here with their song counts, remove someone, lock the room. */
export function GuestsTab({ snapshot, mutate, invite }: { snapshot: RoomSnapshot; mutate: Mutate; invite: React.ReactNode }) {
  const toast = useToast();
  const { room, participants } = snapshot;
  const [query, setQuery] = useState("");
  const [confirming, setConfirming] = useState<string | null>(null);
  const [newCode, setNewCode] = useState(true);
  const [busy, setBusy] = useState(false);
  const locked = room.status === "LOCKED";
  const match = (p: SnapshotPerson) => fold(p.name).includes(fold(query.trim()));
  const pending = participants.filter((p) => p.approval === "PENDING");
  const inRoom = participants.filter((p) => p.approval === "APPROVED");

  async function run(...paths: string[]) {
    setBusy(true);
    try {
      for (const path of paths) await mutate(path);
      return true;
    } catch (error) {
      toast.fail(error);
      return false;
    } finally {
      setBusy(false);
    }
  }
  function toggleConfirm(id: string) {
    setNewCode(true);
    setConfirming(confirming === id ? null : id);
  }
  async function confirmDrop(p: SnapshotPerson, verb: "reject" | "remove") {
    if (await run(`/participants/${p.id}/${verb}`, ...(newCode ? ["/invite/regenerate"] : []))) setConfirming(null);
  }

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <div className="grid gap-3">
        <h2 className="text-2xl">Guests</h2>
        <label className="relative block">
          <span className="sr-only">Search participants</span>
          <Search className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-ink-soft" aria-hidden />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search participants"
            autoComplete="off"
            className="min-h-12 w-full rounded-full border-[1.5px] border-input bg-night py-2 pr-4 pl-11 text-base placeholder:text-ink-soft"
          />
        </label>
      </div>

      {pending.length ? (
        <section aria-labelledby="pending-title">
          <h3 id="pending-title" className="text-sm font-semibold tracking-wide text-jeepney uppercase">
            Pending approval ({pending.length})
          </h3>
          <ul className="mt-2 grid gap-2">
            {pending.filter(match).map((p) => (
              <li key={p.id} className="rounded-lg bg-panel px-4 py-2">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <span className="min-w-36 flex-1 font-semibold wrap-break-word">{p.name}</span>
                  <span className="flex shrink-0 gap-2">
                    <Button variant="outline" disabled={busy} aria-label={`Approve ${p.name}`} onClick={() => void run(`/participants/${p.id}/approve`)}>
                      <Check className="size-4" aria-hidden />
                      Approve
                    </Button>
                    <Button variant="ghost" disabled={busy} aria-label={`Reject ${p.name}`} aria-expanded={confirming === p.id} onClick={() => toggleConfirm(p.id)}>
                      <X className="size-4" aria-hidden />
                      Reject
                    </Button>
                  </span>
                </div>
                {confirming === p.id ? (
                  <ConfirmCodeGroup
                    title={`Turn ${p.name} away?`}
                    action="Reject"
                    busyLabel="Rejecting…"
                    busy={busy}
                    newCode={newCode}
                    setNewCode={setNewCode}
                    onCancel={() => setConfirming(null)}
                    onConfirm={() => void confirmDrop(p, "reject")}
                  />
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby="connected-title">
        <h3 id="connected-title" className="text-sm font-semibold tracking-wide text-jeepney uppercase">
          Connected participants ({inRoom.length})
        </h3>
        <ul className="mt-2 grid gap-2">
          {inRoom.filter(match).map((p) => (
            <li key={p.id} className="rounded-lg bg-panel px-4 py-2">
              <div className="flex min-h-11 items-center gap-3">
                <span aria-hidden className={cn("size-2.5 shrink-0 rounded-full", p.connected ? "bg-ok" : "bg-input")} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{p.name}</span>
                  <span className="block text-sm text-ink-soft">{detail(p)}</span>
                </span>
                {p.role === "HOST" ? null : (
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={`Remove ${p.name}`}
                    aria-expanded={confirming === p.id}
                    onClick={() => toggleConfirm(p.id)}
                  >
                    <MoreHorizontal className="size-5" aria-hidden />
                  </Button>
                )}
              </div>
              {confirming === p.id ? (
                <ConfirmCodeGroup
                  title={`Remove ${p.name} from the party?`}
                  action="Remove"
                  busyLabel="Removing…"
                  busy={busy}
                  newCode={newCode}
                  setNewCode={setNewCode}
                  onCancel={() => setConfirming(null)}
                  onConfirm={() => void confirmDrop(p, "remove")}
                />
              ) : null}
            </li>
          ))}
        </ul>
        {query.trim() && ![...pending, ...inRoom].some(match) ? <p className="mt-2 text-ink-soft">No one called “{query.trim()}”.</p> : null}
      </section>

      <div className="grid gap-2">
        {locked ? <p className="text-sm text-warn">Locked — new guests can’t join</p> : null}
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={busy} onClick={() => void run(locked ? "/unlock" : "/lock")}>
            {locked ? <LockOpen className="size-4" aria-hidden /> : <Lock className="size-4" aria-hidden />}
            {locked ? "Unlock room" : "Lock room"}
          </Button>
          {invite}
        </div>
      </div>
    </div>
  );
}
