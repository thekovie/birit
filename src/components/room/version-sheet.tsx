"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerContent, DrawerDescription, SheetHeader } from "@/components/ui/drawer";
import type { SongbookSong } from "@/server/reservations/songbook";

/** Pick which karaoke video to sing. Only the default (if any) starts selected. */
export function VersionSheet({ song, busy, onReserve, onClose, cta, onPaste }: { song: SongbookSong | null; busy: boolean; onReserve: (versionId: string) => void; onClose: () => void; cta?: string; onPaste?: () => void }) {
  return (
    <Drawer open={song !== null} onOpenChange={(open) => !open && onClose()}>
      <DrawerContent>{song ? <Versions key={song.id} song={song} busy={busy} onReserve={onReserve} cta={cta} onPaste={onPaste} /> : null}</DrawerContent>
    </Drawer>
  );
}

function Versions({ song, busy, onReserve, cta = "Reserve song", onPaste }: { song: SongbookSong; busy: boolean; onReserve: (versionId: string) => void; cta?: string; onPaste?: () => void }) {
  const [picked, setPicked] = useState<string | null>(song.versions.find((v) => v.isDefault)?.id ?? null);
  return (
    <>
      <SheetHeader className="line-clamp-2 wrap-anywhere">
        {song.title} · {song.artist}
      </SheetHeader>
      <DrawerDescription className="sr-only">Pick a version to reserve.</DrawerDescription>
      <fieldset className="mt-3 grid gap-2">
        <legend className="mb-1 font-semibold">Pick a version</legend>
        {song.versions.map((v) => (
          <label key={v.id} className="flex min-h-12 cursor-pointer items-center gap-3 rounded-md bg-elevated px-3 py-2">
            <input type="radio" name="version" checked={picked === v.id} onChange={() => setPicked(v.id)} className="size-5 shrink-0 accent-primary" />
            <span className="min-w-0 flex-1">
              <span className="block wrap-anywhere font-semibold">{v.label}</span>
              {v.channel ? <span className="block truncate text-sm text-fg-muted">{v.channel}</span> : null}
            </span>
            {v.isDefault ? <span className="shrink-0 text-sm text-fg-muted">Default</span> : null}
          </label>
        ))}
      </fieldset>
      <Button size="lg" className="mt-4 w-full" disabled={busy || picked === null} onClick={() => picked && onReserve(picked)}>
        {busy ? (onPaste ? "Working…" : "Reserving…") : cta}
      </Button>
      {onPaste ? (
        <Button variant="ghost" className="mt-1 w-full" onClick={onPaste}>
          Paste a link instead
        </Button>
      ) : null}
    </>
  );
}

/** A one-tap reserve hit a song someone already reserved: say so, let the person go ahead anyway. */
export function DuplicateSheet({ who, busy, onConfirm, onClose }: { who: string | null; busy: boolean; onConfirm: () => void; onClose: () => void }) {
  return (
    <Drawer open={who !== null} onOpenChange={(open) => !open && onClose()}>
      <DrawerContent>
        <SheetHeader>Already in the queue</SheetHeader>
        <DrawerDescription className="mt-1 text-fg-muted">{who ?? ""} already has this song waiting. Reserve it again anyway?</DrawerDescription>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Never mind
          </Button>
          <Button disabled={busy} onClick={onConfirm}>
            {busy ? "Reserving…" : "Reserve anyway"}
          </Button>
        </div>
      </DrawerContent>
    </Drawer>
  );
}
