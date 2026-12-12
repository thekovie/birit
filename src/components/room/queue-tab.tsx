"use client";

import { ReservationRow, RowMenu } from "@/components/room/reservation-row";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import type { Mutate } from "@/hooks/use-room";
import type { RoomSnapshot } from "@/lib/snapshot";
import { cn } from "@/lib/utils";

/** Who sings when. Everyone sees it; the host gets the mode switch and the per-song overrides. */
export function QueueTab({ snapshot, mutate }: { snapshot: RoomSnapshot; mutate: Mutate }) {
  const toast = useToast();
  const { room, me, participants, queue } = snapshot;
  const isHost = me.role === "HOST";
  const mode = room.settings.queueMode;
  const pending = queue.filter((r) => r.status === "PENDING");
  const ranked = pending.some((r) => r.manualRank !== null);

  const act = (path: string, body?: unknown) => mutate(path, body).catch(toast.fail);
  const modeButton = (value: "fair" | "fifo", label: string) => (
    <button
      type="button"
      aria-pressed={mode === value}
      onClick={() => mode !== value && void act("/queue/mode", { mode: value })}
      className={cn("min-h-11 cursor-pointer rounded-full px-4 font-semibold", mode === value ? "bg-magenta text-on-magenta" : "text-ink hover:bg-raise")}
    >
      {label}
    </button>
  );

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div>
        <h2 className="text-2xl">Queue</h2>
        <p data-testid="queue-header" className="text-ink-soft">
          {mode === "fair" ? "Fair rotation" : "First come, first served"} · {pending.length} {pending.length === 1 ? "song" : "songs"} left
        </p>
      </div>
      {isHost ? (
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Queue order" className="inline-flex gap-1 rounded-full border border-input bg-panel p-1">
            {modeButton("fair", "Fair")}
            {modeButton("fifo", "In order")}
          </div>
          {ranked ? (
            <Button variant="ghost" onClick={() => void act("/queue/reset")}>
              Reset order
            </Button>
          ) : null}
        </div>
      ) : null}

      {pending.length ? (
        <section aria-labelledby="next-title">
          <h3 id="next-title" className="text-sm tracking-wide text-jeepney">UP NEXT</h3>
          <ol className="mt-2 grid grid-cols-[minmax(0,1fr)] gap-2">
            {pending.map((r, i) => (
              <ReservationRow key={r.id} r={r} number={String(i + 1)}>
                {isHost || r.isMine ? (
                  <RowMenu r={r} roomId={room.id} hostActions={isHost} queueMode={mode} canUp={i > 0 && !pending[i - 1].pinnedNext && !r.pinnedNext} canDown={i < pending.length - 1 && !r.pinnedNext && !pending[i + 1].pinnedNext} me={me} people={participants} mutate={mutate} />
                ) : null}
              </ReservationRow>
            ))}
          </ol>
        </section>
      ) : (
        <div className="rounded-lg border border-dashed border-rule px-4 py-8 text-center">
          <p className="text-xl font-bold font-display">Nothing in the queue</p>
          <p className="mt-1 text-sm text-ink-soft">When songs are reserved, they line up here.</p>
        </div>
      )}
    </div>
  );
}
