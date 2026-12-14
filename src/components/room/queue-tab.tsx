"use client";

import { useState } from "react";
import { ReplaceFlow } from "@/components/room/replace-flow";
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
  const current = queue.find((r) => r.status === "CALLED" || r.status === "PLAYING");
  const failed = isHost ? queue.filter((r) => r.status === "NEEDS_REPLACEMENT") : [];
  const [replacing, setReplacing] = useState<string | null>(null);
  const ranked = pending.some((r) => r.manualRank !== null);

  const act = (path: string, body?: unknown) => mutate(path, body).catch(toast.fail);
  const modeButton = (value: "fair" | "fifo", label: string) => (
    <button
      type="button"
      aria-pressed={mode === value}
      onClick={() => mode !== value && void act("/queue/mode", { mode: value })}
      className={cn("min-h-11 cursor-pointer rounded-md px-4 font-semibold", mode === value ? "bg-primary text-on-primary" : "text-fg hover:bg-elevated")}
    >
      {label}
    </button>
  );

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div>
        <h2 className="text-2xl">Queue</h2>
        <p data-testid="queue-header" className="text-fg-muted">
          {mode === "fair" ? "Fair rotation" : "First come, first served"} · {pending.length} {pending.length === 1 ? "song" : "songs"} left
        </p>
      </div>
      {isHost ? (
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Queue order" className="inline-flex gap-1 rounded-md border border-line-strong bg-surface p-1">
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

      {failed.length ? (
        <section id="needs-attention" aria-labelledby="attention-title">
          <h3 id="attention-title" className="text-sm tracking-wide text-warn">NEEDS ATTENTION</h3>
          <ul className="mt-2 grid grid-cols-[minmax(0,1fr)] divide-y divide-line">
            {failed.map((r) => (
              <ReservationRow key={r.id} r={r} number="!">
                <div className="basis-full flex flex-wrap items-center gap-2">
                  <span className="basis-full text-sm text-fg-muted">{r.failure?.reason ?? "This video couldn’t play"}</span>
                  <Button variant="outline" className="max-[359px]:px-3" onClick={() => void act(`/reservations/${r.id}/retry`)}>Try again</Button>
                  <Button variant="outline" className="max-[359px]:px-3" onClick={() => setReplacing(r.id)}>Replace</Button>
                  <Button variant="ghost" className="max-[359px]:px-3" onClick={() => void act(`/reservations/${r.id}/drop`)}>Drop</Button>
                </div>
              </ReservationRow>
            ))}
          </ul>
        </section>
      ) : null}
      {current ? (
        <section aria-labelledby="sing-title">
          <h3 id="sing-title" className="eyebrow text-accent-ink">NOW SINGING</h3>
          <ol className="mt-2 grid grid-cols-[minmax(0,1fr)] divide-y divide-line">
            <ReservationRow r={current} number="♪" />
          </ol>
        </section>
      ) : null}

      {pending.length ? (
        <section aria-labelledby="next-title">
          <h3 id="next-title" className="eyebrow">UP NEXT</h3>
          <ol className="mt-2 grid grid-cols-[minmax(0,1fr)] divide-y divide-line">
            {pending.map((r, i) => (
              <ReservationRow key={r.id} r={r} number={r.pinnedNext ? "Next" : String(i + 1)}>
                {isHost || r.isMine ? (
                  <RowMenu r={r} roomId={room.id} hostActions={isHost} queueMode={mode} canUp={i > 0 && !pending[i - 1].pinnedNext && !r.pinnedNext} canDown={i < pending.length - 1 && !r.pinnedNext && !pending[i + 1].pinnedNext} me={me} people={participants} mutate={mutate} />
                ) : null}
              </ReservationRow>
            ))}
          </ol>
        </section>
      ) : (
        <div className="rounded-md border border-dashed border-line px-4 py-8 text-center">
          <p className="text-xl font-bold font-display">Nothing in the queue</p>
          <p className="mt-1 text-sm text-fg-muted">When songs are reserved, they line up here.</p>
        </div>
      )}

      <ReplaceFlow row={queue.find((r) => r.id === replacing) ?? null} roomId={room.id} me={me} people={participants} mutate={mutate} onClose={() => setReplacing(null)} />
    </div>
  );
}
