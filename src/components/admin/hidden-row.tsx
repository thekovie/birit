"use client";

import { Button } from "@/components/ui/button";
import { Thumb } from "@/components/room/reservation-row";
import type { HiddenItem } from "@/server/admin/lists";
import { useAdminAction } from "./use-admin-action";
import { WatchLink } from "./watch-link";

export function HiddenRow({ item }: { item: HiddenItem }) {
  const { run, busy, error } = useAdminAction();
  return (
    <li className="grid gap-3 rounded-md bg-surface px-4 py-4">
      <div className="flex items-start gap-3">
        <Thumb src={item.thumbnailUrl} />
        <div className="min-w-0 flex-1">
          <p className="font-semibold break-words">{item.songTitle ? `${item.songTitle} - ${item.artist}` : item.label}</p>
          <p className="text-sm break-words text-fg-muted">
            Failed in {item.failedRooms} {item.failedRooms === 1 ? "party" : "parties"} <span className="whitespace-nowrap">· {item.label}</span>
          </p>
        </div>
      </div>
      {error ? (
        <p role="alert" className="text-bad">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <WatchLink videoId={item.videoId} />
        <Button variant="outline" disabled={busy} onClick={() => void run(`/api/admin/versions/${item.id}/restore`, {}, "Restored")}>
          Restore
        </Button>
      </div>
    </li>
  );
}
