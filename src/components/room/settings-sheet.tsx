"use client";

import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerContent, DrawerDescription, SheetHeader } from "@/components/ui/drawer";
import { Confirm } from "@/components/ui/confirm";
import { errorText } from "@/components/ui/toast";
import type { Mutate } from "@/hooks/use-room";
import type { RoomSnapshot } from "@/lib/snapshot";
import { cn } from "@/lib/utils";

const MAX_SONGS = 10;

function Switch({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled: boolean; onChange: (next: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="flex min-h-11 w-full cursor-pointer items-center justify-between gap-4 py-1 text-left font-semibold disabled:opacity-45"
    >
      {label}
      <span aria-hidden className={cn("relative h-7 w-12 shrink-0 rounded-full border-[1.5px] transition-colors", checked ? "border-primary bg-primary" : "border-line-strong bg-bg")}>
        <span className={cn("absolute top-0.5 left-0.5 size-5 rounded-full transition-transform", checked ? "translate-x-5 bg-on-primary" : "bg-fg-muted")} />
      </span>
    </button>
  );
}

/** Host only: the room's switches. Each change saves on its own; a failure shows an inline error and the switch stays as the server has it. */
export function SettingsSheet({ open, onOpenChange, snapshot, mutate }: { open: boolean; onOpenChange: (open: boolean) => void; snapshot: RoomSnapshot; mutate: Mutate }) {
  const [error, setError] = useState<string | null>(null);
  const songsId = useId();
  const [busy, setBusy] = useState(false);
  const [clearing, setClearing] = useState(false);
  const { room, queue } = snapshot;
  const { reservationsOpen, guestApproval, maxPending, queueMode } = room.settings;
  const waiting = queue.filter((r) => r.status === "PENDING" || r.status === "NEEDS_REPLACEMENT").length;

  async function save(path: string, body?: unknown) {
    setBusy(true);
    setError(null);
    try {
      await mutate(path, body);
      return true;
    } catch (failure) {
      // The toast region sits outside the modal drawer, where screen readers can't reach it.
      setError(errorText(failure));
      return false;
    } finally {
      setBusy(false);
    }
  }
  const order = (value: "fair" | "fifo", label: string) => (
    <label className="flex min-h-11 cursor-pointer items-center gap-2">
      <input type="radio" name="turn-order" checked={queueMode === value} disabled={busy} onChange={() => void save("/queue/mode", { mode: value })} className="size-5 accent-primary" />
      {label}
    </label>
  );

  return (
    <Drawer
      open={open}
      onOpenChange={(next) => {
        if (!next) setError(null);
        onOpenChange(next);
      }}
    >
      <DrawerContent>
        <SheetHeader>Party settings</SheetHeader>
        <DrawerDescription className="sr-only">Changes save as you make them.</DrawerDescription>
        <div className="mt-3 grid divide-y divide-line">
          <Switch label="Taking song requests" checked={reservationsOpen} disabled={busy} onChange={(next) => void save("/settings", { reservationsOpen: next })} />
          <Switch label="Lock room (no new guests)" checked={room.status === "LOCKED"} disabled={busy} onChange={(next) => void save(next ? "/lock" : "/unlock")} />
          <Switch label="Ask me before guests join" checked={guestApproval} disabled={busy} onChange={(next) => void save("/settings", { guestApproval: next })} />
          <div className="flex min-h-11 items-center justify-between gap-4 py-1">
            <label htmlFor={songsId} className="font-semibold">
              Songs per person
            </label>
            <select
              id={songsId}
              value={maxPending}
              disabled={busy}
              onChange={(e) => void save("/settings", { maxPending: Number(e.target.value) })}
              className="min-h-11 rounded-md border-[1.5px] border-line-strong bg-bg px-3 text-base"
            >
              {Array.from({ length: MAX_SONGS }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </div>
          <fieldset className="py-2">
            <legend className="pt-1 font-semibold">Turn order</legend>
            <div className="flex flex-wrap gap-x-4">
              {order("fair", "Fair")}
              {order("fifo", "In order")}
            </div>
          </fieldset>
          <div className="grid gap-2 pt-4">
            {clearing ? (
              <Confirm
                label={`Cancel ${waiting} ${waiting === 1 ? "song" : "songs"}?`}
                body="Everyone’s waiting songs are cancelled. The song being sung keeps going."
                action={`Cancel ${waiting === 1 ? "it" : "them"}`}
                keepLabel="Keep them"
                busy={busy}
                onKeep={() => setClearing(false)}
                onConfirm={async () => {
                  if (await save("/queue/clear")) setClearing(false);
                }}
              />
            ) : (
              <Button variant="danger" disabled={busy || !waiting} onClick={() => setClearing(true)}>
                Clear the queue
              </Button>
            )}
          </div>
        </div>
        {error ? (
          <p role="alert" className="mt-3 text-bad">
            {error}
          </p>
        ) : null}
      </DrawerContent>
    </Drawer>
  );
}
