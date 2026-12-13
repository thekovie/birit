"use client";

import { useState } from "react";
import { PasteLinkSheet } from "@/components/room/paste-link-sheet";
import { songTitle } from "@/components/room/reservation-row";
import { VersionSheet } from "@/components/room/version-sheet";
import { useToast } from "@/components/ui/toast";
import type { Mutate } from "@/hooks/use-room";
import type { RoomSnapshot, SnapshotReservation } from "@/lib/snapshot";

/** Give a song a new video: other versions of the same song first when there are any, otherwise paste a link. */
export function ReplaceFlow({ row, roomId, me, people, mutate, onClose }: { row: SnapshotReservation | null; roomId: string; me: RoomSnapshot["me"]; people: RoomSnapshot["participants"]; mutate: Mutate; onClose: () => void }) {
  const toast = useToast();
  const [pasting, setPasting] = useState(false);
  const [busy, setBusy] = useState(false);
  const alts = row?.altVersions ?? [];
  const close = () => {
    setPasting(false);
    onClose();
  };

  async function use(versionId: string) {
    if (!row) return;
    setBusy(true);
    try {
      await mutate(`/reservations/${row.id}/replace`, { versionId });
      toast.show("Video replaced");
      close();
    } catch (error) {
      toast.fail(error);
    } finally {
      setBusy(false);
    }
  }

  const versionSong = row && alts.length && !pasting ? { id: row.id, title: songTitle(row), artist: row.performerName, categories: [], versions: alts } : null;
  return (
    <>
      <VersionSheet song={versionSong} busy={busy} cta="Use this version" onReserve={(id) => void use(id)} onPaste={() => setPasting(true)} onClose={close} />
      <PasteLinkSheet open={row !== null && !versionSong} onOpenChange={(open) => !open && close()} roomId={roomId} me={me} people={people} mutate={mutate} replace={row ? { id: row.id, title: songTitle(row) } : undefined} />
    </>
  );
}
