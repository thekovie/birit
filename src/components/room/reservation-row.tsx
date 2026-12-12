"use client";

import { MoreHorizontal } from "lucide-react";
import { useState } from "react";
import { PasteLinkSheet } from "@/components/room/paste-link-sheet";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerContent, SheetHeader } from "@/components/ui/drawer";
import { useToast } from "@/components/ui/toast";
import type { Mutate } from "@/hooks/use-room";
import type { RoomSnapshot, SnapshotReservation } from "@/lib/snapshot";

export function Thumb({ src }: { src: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- ytimg thumbnails are small and already sized
  return <img src={src} alt="" loading="lazy" width={96} height={54} className="aspect-video w-20 shrink-0 rounded-md bg-raise object-cover" />;
}

export const songTitle = (r: Pick<SnapshotReservation, "title">) => r.title ?? "YouTube video (details unavailable)";

/** A song: thumbnail, title (2 lines at most), who sings it (or the channel, in your own list). Mine says "You" in bold, not just a colour. */
export function ReservationRow({ r, number, showChannel, children }: { r: SnapshotReservation; number: string; showChannel?: boolean; children?: React.ReactNode }) {
  return (
    <li className="flex items-center gap-3 rounded-lg bg-panel px-3 py-2">
      <span className="led w-7 shrink-0 text-center text-jeepney">{number}</span>
      <Thumb src={r.thumbnailUrl} />
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 wrap-anywhere font-semibold">{songTitle(r)}</span>
        <span className="block truncate text-sm text-ink-soft">{showChannel ? r.channel : r.isMine ? <strong className="text-ink">You</strong> : r.performerName}</span>
      </span>
      {children}
    </li>
  );
}

interface MenuProps {
  r: SnapshotReservation;
  roomId: string;
  /** The queue tab for the host: all the host overrides. Elsewhere only Replace and Cancel on your own songs. */
  hostActions: boolean;
  queueMode: "fair" | "fifo";
  canUp: boolean;
  canDown: boolean;
  me: RoomSnapshot["me"];
  people: RoomSnapshot["participants"];
  mutate: Mutate;
}

export function RowMenu({ r, roomId, hostActions, queueMode, canUp, canDown, me, people, mutate }: MenuProps) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [confirming, setConfirming] = useState<"cancel" | "defer" | null>(null);
  const title = songTitle(r);
  const editable = r.status === "PENDING" || r.status === "NEEDS_REPLACEMENT";
  if (!editable) return null;

  // Close first: a toast outside an open sheet is hidden from screen readers and can't be tapped.
  async function run(path: string, body?: unknown) {
    setOpen(false);
    try {
      await mutate(path, body);
    } catch (error) {
      toast.fail(error);
    }
  }
  // -mx-3 lets the hover background bleed so the text lines up with the title.
  const item = "-mx-3 flex min-h-12 w-[calc(100%+1.5rem)] cursor-pointer items-center rounded-lg px-3 text-left font-semibold hover:bg-raise";

  return (
    <>
      <Button size="icon" variant="ghost" aria-label={`Options for ${title}`} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <MoreHorizontal className="size-5" aria-hidden />
      </Button>
      <Drawer open={open} onOpenChange={(next) => { setOpen(next); if (!next) setConfirming(null); }}>
        <DrawerContent aria-describedby={undefined}>
          <SheetHeader className="line-clamp-2 wrap-anywhere text-xl">{title}</SheetHeader>
          {confirming === "defer" ? (
            <div role="group" aria-label={`Defer ${r.performerName}?`} className="mt-3 grid gap-3">
              <p className="font-semibold">Move all of {r.performerName}’s songs back one round?</p>
              <div className="flex flex-wrap justify-end gap-2">
                <Button variant="ghost" onClick={() => setConfirming(null)}>
                  Keep
                </Button>
                <Button onClick={() => void run(`/performers/${r.performerId}/defer`)}>Defer</Button>
              </div>
            </div>
          ) : confirming ? (
            <div role="group" aria-label={hostActions ? "Remove this song?" : "Cancel this song?"} className="mt-3 grid gap-3">
              <p className="font-semibold">{hostActions ? "Remove this song from the queue?" : "Cancel this song? Your place goes to the next song."}</p>
              <div className="flex flex-wrap justify-end gap-2">
                <Button variant="ghost" onClick={() => setConfirming(null)}>
                  Keep
                </Button>
                <Button variant="danger" onClick={() => void run(`/reservations/${r.id}/cancel`)}>
                  {hostActions ? "Remove" : "Cancel song"}
                </Button>
              </div>
            </div>
          ) : (
            <ul className="mt-3 grid gap-1">
              {hostActions ? (
                <>
                  {r.pinnedNext || r.position === 1 ? null : (
                    <li>
                      <button type="button" className={item} onClick={() => void run(`/reservations/${r.id}/play-next`)}>
                        Play next
                      </button>
                    </li>
                  )}
                  {canUp ? (
                    <li>
                      <button type="button" className={item} onClick={() => void run(`/reservations/${r.id}/move`, { direction: "up" })}>
                        Move up
                      </button>
                    </li>
                  ) : null}
                  {canDown ? (
                    <li>
                      <button type="button" className={item} onClick={() => void run(`/reservations/${r.id}/move`, { direction: "down" })}>
                        Move down
                      </button>
                    </li>
                  ) : null}
                  {queueMode === "fair" && r.status === "PENDING" ? (
                    <li>
                      <button type="button" className={item} onClick={() => setConfirming("defer")}>
                        Defer {r.performerName}
                      </button>
                    </li>
                  ) : null}
                </>
              ) : (
                <li>
                  <button type="button" className={item} onClick={() => { setOpen(false); setReplacing(true); }}>
                    Replace video
                  </button>
                </li>
              )}
              <li>
                <button type="button" className={`${item} text-bad`} onClick={() => setConfirming("cancel")}>
                  {hostActions ? "Remove" : "Cancel song"}
                </button>
              </li>
            </ul>
          )}
        </DrawerContent>
      </Drawer>
      <PasteLinkSheet open={replacing} onOpenChange={setReplacing} roomId={roomId} me={me} people={people} mutate={mutate} replace={{ id: r.id, title }} />
    </>
  );
}
