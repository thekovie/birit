"use client";

import { Plus } from "lucide-react";
import { NowCard } from "@/components/room/now-card";
import { PeopleList } from "@/components/room/people-list";
import { RecoveryCard } from "@/components/room/recovery-card";
import { ReservationRow, RowMenu } from "@/components/room/reservation-row";
import { Button } from "@/components/ui/button";
import type { Mutate } from "@/hooks/use-room";
import type { RoomSnapshot, SnapshotReservation } from "@/lib/snapshot";

const ordinal = (n: number) => `${n}${["th", "st", "nd", "rd"][n % 100 > 10 && n % 100 < 14 ? 0 : Math.min(n % 10, 4) % 4]}`;

const marker = (r: SnapshotReservation) =>
  r.status === "PLAYING" ? "♪" : r.status === "CALLED" ? "Next" : r.status === "NEEDS_REPLACEMENT" ? "!" : `#${r.position}`;

const UP_NEXT_ROWS = 3;

/** Now singing, your turn, (host) up next, your songs, then (guest) the people. */
export function HomeTab({ snapshot, mutate, onReserve, onConnect, onQueue }: { snapshot: RoomSnapshot; mutate: Mutate; onReserve: () => void; onConnect: () => void; onQueue: () => void }) {
  const { room, me, participants, mine, queue } = snapshot;
  const isHost = me.role === "HOST";
  const { maxPending, reservationsOpen, queueMode } = room.settings;
  const waiting = mine.filter((r) => r.status === "PENDING" || r.status === "NEEDS_REPLACEMENT");
  const active = mine.find((r) => r.status === "CALLED" || r.status === "PLAYING");
  const next = Math.min(...mine.map((r) => r.position ?? Infinity));
  const atLimit = !isHost && waiting.length >= maxPending;
  const paused = !isHost && !reservationsOpen;
  const pending = queue.filter((r) => r.status === "PENDING");
  const reason = paused ? "The host has paused reservations." : atLimit ? `You have ${maxPending} songs waiting. Wait for one to be sung first.` : null;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <NowCard snapshot={snapshot} mutate={mutate} onConnect={onConnect} />

      <section aria-labelledby="turn-title" className="rounded-lg border border-rule bg-panel px-4 py-4">
        <h2 id="turn-title" className="text-sm font-semibold tracking-wide text-jeepney">
          YOUR TURN
        </h2>
        <p className="mt-1 text-lg font-semibold">
          {active
            ? active.status === "PLAYING"
              ? "You’re singing now!"
              : "You’re up — get ready!"
            : Number.isFinite(next)
            ? next === 1
              ? "You’re up next!"
              : `You’re ${ordinal(next)} in line · ${waiting.length} ${waiting.length === 1 ? "song" : "songs"} reserved`
            : "Reserve a song to get in line."}
        </p>
        <Button className="mt-3 w-full" size={isHost ? "md" : "lg"} variant={isHost ? "outline" : "primary"} disabled={Boolean(reason)} aria-describedby={reason ? "turn-reason" : undefined} onClick={onReserve}>
          <Plus className="size-5" aria-hidden />
          Reserve a song
        </Button>
        {reason ? (
          <p id="turn-reason" className="mt-2 text-sm text-ink-soft">
            {reason}
          </p>
        ) : null}
      </section>

      {isHost && pending.length ? (
        <section aria-labelledby="home-next-title">
          <h2 id="home-next-title" className="text-sm font-semibold tracking-wide text-jeepney">
            UP NEXT
          </h2>
          <ol className="mt-2 grid grid-cols-[minmax(0,1fr)] gap-2">
            {pending.slice(0, UP_NEXT_ROWS).map((r, i) => (
              <ReservationRow key={r.id} r={r} number={r.pinnedNext ? "Next" : String(i + 1)}>
                <RowMenu r={r} roomId={room.id} hostActions queueMode={queueMode} canUp={i > 0 && !pending[i - 1].pinnedNext && !r.pinnedNext} canDown={i < pending.length - 1 && !r.pinnedNext && !pending[i + 1].pinnedNext} me={me} people={participants} mutate={mutate} />
              </ReservationRow>
            ))}
          </ol>
          <Button variant="outline" className="mt-2 w-full" onClick={onQueue}>
            See full queue
          </Button>
        </section>
      ) : null}

      <section aria-labelledby="mine-title">
        <div className="flex items-baseline justify-between">
          <h2 id="mine-title" className="text-xl">
            My songs
          </h2>
          {isHost ? null : (
            <span className="led text-jeepney" aria-label={`${waiting.length} of ${maxPending} songs`}>
              {waiting.length}/{maxPending}
            </span>
          )}
        </div>
        {mine.length ? (
          <ul className="mt-2 grid grid-cols-[minmax(0,1fr)] gap-2">
            {mine.map((r) => (
              <ReservationRow key={r.id} r={r} number={marker(r)} showChannel>
                <RowMenu r={r} roomId={room.id} hostActions={false} queueMode={queueMode} canUp={false} canDown={false} me={me} people={participants} mutate={mutate} />
                {r.status === "NEEDS_REPLACEMENT" ? <span className="basis-full text-sm text-warn">Couldn’t play</span> : null}
              </ReservationRow>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-ink-soft">Nothing reserved yet.</p>
        )}
      </section>

      <RecoveryCard roomId={room.id} />
      {isHost ? null : <PeopleList people={participants} meId={me.participantId} />}
    </div>
  );
}
