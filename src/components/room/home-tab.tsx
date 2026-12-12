"use client";

import { Mic2, Plus } from "lucide-react";
import { PeopleList } from "@/components/room/people-list";
import { RecoveryCard } from "@/components/room/recovery-card";
import { ReservationRow, RowMenu } from "@/components/room/reservation-row";
import { Button } from "@/components/ui/button";
import type { Mutate } from "@/hooks/use-room";
import type { RoomSnapshot } from "@/lib/snapshot";

const ordinal = (n: number) => `${n}${["th", "st", "nd", "rd"][n % 100 > 10 && n % 100 < 14 ? 0 : Math.min(n % 10, 4) % 4]}`;

/** Now singing (a stub until playback lands), your turn, your songs, then the people. */
export function HomeTab({ snapshot, mutate, onReserve }: { snapshot: RoomSnapshot; mutate: Mutate; onReserve: () => void }) {
  const { room, me, participants, mine } = snapshot;
  const isHost = me.role === "HOST";
  const { maxPending, reservationsOpen, queueMode } = room.settings;
  const waiting = mine.filter((r) => r.status === "PENDING" || r.status === "NEEDS_REPLACEMENT");
  const next = Math.min(...mine.map((r) => r.position ?? Infinity));
  const atLimit = !isHost && waiting.length >= maxPending;
  const paused = !isHost && !reservationsOpen;
  const reason = paused ? "The host has paused reservations." : atLimit ? `You have ${maxPending} songs waiting. Wait for one to be sung first.` : null;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <section aria-labelledby="now-title" className="spot rounded-lg border border-rule px-4 py-8 text-center shadow-card">
        <Mic2 className="mx-auto size-8 text-jeepney" aria-hidden />
        <h2 id="now-title" className="mt-2 text-sm font-semibold tracking-wide text-jeepney">
          NOW SINGING
        </h2>
        <p className="mt-1 text-2xl font-bold font-display">No one’s singing yet</p>
      </section>

      <section aria-labelledby="turn-title" className="rounded-lg border border-rule bg-panel px-4 py-4">
        <h2 id="turn-title" className="text-sm font-semibold tracking-wide text-jeepney">
          YOUR TURN
        </h2>
        <p className="mt-1 text-lg font-semibold">
          {Number.isFinite(next)
            ? next === 1
              ? "You’re up next!"
              : `You’re ${ordinal(next)} in line · ${waiting.length} ${waiting.length === 1 ? "song" : "songs"} reserved`
            : "Reserve a song to get in line."}
        </p>
        <Button className="mt-3 w-full" size="lg" disabled={Boolean(reason)} aria-describedby={reason ? "turn-reason" : undefined} onClick={onReserve}>
          <Plus className="size-5" aria-hidden />
          Reserve a song
        </Button>
        {reason ? (
          <p id="turn-reason" className="mt-2 text-sm text-ink-soft">
            {reason}
          </p>
        ) : null}
      </section>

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
              <ReservationRow key={r.id} r={r} number={r.position ? `#${r.position}` : "–"} showChannel>
                <RowMenu r={r} roomId={room.id} hostActions={false} queueMode={queueMode} canUp={false} canDown={false} me={me} people={participants} mutate={mutate} />
              </ReservationRow>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-ink-soft">Nothing reserved yet.</p>
        )}
      </section>

      <RecoveryCard roomId={room.id} />
      <PeopleList people={participants} meId={me.participantId} isHost={isHost} mutate={mutate} />
    </div>
  );
}
