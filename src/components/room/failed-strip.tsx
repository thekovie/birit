"use client";

import { AlertTriangle } from "lucide-react";
import { songTitle } from "@/components/room/reservation-row";
import { Button } from "@/components/ui/button";
import type { RoomSnapshot } from "@/lib/snapshot";

const box = "mx-4 mt-2 flex items-center gap-2 rounded-md border border-warn bg-surface px-3 py-1 text-sm";

/** On every tab: the singer's own failed videos (Replace), or the host's count of songs that need attention (View). */
export function FailedStrip({ snapshot, onReplace, onView }: { snapshot: RoomSnapshot; onReplace: (id: string) => void; onView: () => void }) {
  const failed = snapshot.queue.filter((r) => r.status === "NEEDS_REPLACEMENT");
  if (!failed.length) return null;
  if (snapshot.me.role === "HOST") {
    return (
      <div role="status" data-testid="failed-strip" className={box}>
        <AlertTriangle className="size-4 shrink-0 text-warn" aria-hidden />
        <span className="min-w-0 flex-1">{`${failed.length} ${failed.length === 1 ? "song needs" : "songs need"} attention`}</span>
        <Button size="md" variant="ghost" onClick={onView}>
          View
        </Button>
      </div>
    );
  }
  const mine = failed.filter((r) => r.isMine);
  return (
    <div role="status" data-testid="failed-strip" className="grid gap-1">
      {mine.map((r) => (
        <div key={r.id} className={box}>
          <AlertTriangle className="size-4 shrink-0 text-warn" aria-hidden />
          <span className="min-w-0 flex-1">
            Your video couldn’t play
            {mine.length > 1 ? <strong className="block truncate">{songTitle(r)}</strong> : null}
            {r.failureReason ? <span className="block text-fg-muted">{r.failureReason}</span> : null}
          </span>
          <Button size="md" variant="ghost" onClick={() => onReplace(r.id)} aria-label={mine.length > 1 ? `Replace ${songTitle(r)}` : undefined}>
            Replace
          </Button>
        </div>
      ))}
    </div>
  );
}
