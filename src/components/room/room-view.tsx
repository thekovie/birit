"use client";

import { Home, ListMusic, Mic2, Search } from "lucide-react";
import { useState } from "react";
import { LogoMark } from "@/components/brand/logo";
import { ConnectionPill } from "@/components/room/connection-pill";
import { InviteSheet } from "@/components/room/invite-sheet";
import { MenuSheet } from "@/components/room/menu-sheet";
import { PeopleList } from "@/components/room/people-list";
import { RecoveryCard } from "@/components/room/recovery-card";
import { useOnline } from "@/hooks/use-online";
import { useRoom } from "@/hooks/use-room";
import type { RoomSnapshot } from "@/lib/snapshot";
import { cn } from "@/lib/utils";
import { LeftRoom } from "./left-room";

const TABS = [
  { id: "home", label: "Home", Icon: Home },
  { id: "songbook", label: "Songbook", Icon: Search },
  { id: "queue", label: "Queue", Icon: ListMusic },
] as const;
type Tab = (typeof TABS)[number]["id"];

function Empty({ title, body }: { title: string; body: string }) {
  return (
    <div className="rounded-lg border border-dashed border-rule px-4 py-8 text-center">
      <p className="text-xl font-bold font-display">{title}</p>
      <p className="mt-1 text-sm text-ink-soft">{body}</p>
    </div>
  );
}

export function RoomView({ initial, appUrl }: { initial: RoomSnapshot; appUrl: string }) {
  const { snapshot, stream, revoked, mutate } = useRoom(initial);
  const online = useOnline();
  const [tab, setTab] = useState<Tab>("home");
  if (revoked) return <LeftRoom roomId={snapshot.room.id} />;

  const { room, me, participants, presence } = snapshot;
  const isHost = me.role === "HOST";
  const waiting = me.approval === "PENDING";

  return (
    <div className="mx-auto flex h-dvh max-w-lg flex-col">
      <header className="flex items-center gap-2 border-b border-rule px-4 pt-[calc(env(safe-area-inset-top)+0.5rem)] pb-2">
        <LogoMark className="size-8" />
        <div className="min-w-0 flex-1">
          <h1 className="line-clamp-2 break-words text-xl leading-tight">{room.name}</h1>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-soft">
            <span data-testid="room-code" className="led rounded bg-panel px-1.5 text-jeepney">{room.code}</span>
            <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-ok-wash px-2 text-ok" data-testid="live-pill">
              <span aria-hidden className="size-1.5 rounded-full bg-ok" />
              Live
            </span>
            {waiting ? null : <span data-testid="presence" className="whitespace-nowrap">{presence} here</span>}
          </p>
        </div>
        {isHost ? <InviteSheet appUrl={appUrl} code={room.code} partyName={room.name} people={presence} onRegenerate={() => mutate("/invite/regenerate")} /> : null}
        <MenuSheet roomId={room.id} name={me.name} role={me.role} />
      </header>

      <div className="px-4">
        <ConnectionPill online={online} stream={stream} />
      </div>

      <main className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4">
        {waiting ? (
          <Empty title="Waiting for the host" body="The host will let you in shortly. This page updates by itself." />
        ) : tab === "home" ? (
          <div className="grid gap-6">
            <RecoveryCard roomId={room.id} />
            <section aria-labelledby="now-title" className="spot rounded-lg border border-rule px-4 py-8 text-center shadow-card">
              <Mic2 className="mx-auto size-8 text-jeepney" aria-hidden />
              <h2 id="now-title" className="mt-2 text-sm font-semibold tracking-wide text-jeepney">
                NOW SINGING
              </h2>
              <p className="mt-1 text-2xl font-bold font-display">No one’s singing yet</p>
            </section>
            <PeopleList people={participants} meId={me.participantId} isHost={isHost} mutate={mutate} />
          </div>
        ) : tab === "songbook" ? (
          <Empty title="The songbook is empty for now" body="Songs you can sing will show up here." />
        ) : (
          <Empty title="Nothing in the queue" body="When songs are reserved, they line up here." />
        )}
      </main>

      {waiting ? null : (
      <nav aria-label="Party" className="border-t border-rule bg-panel pb-[env(safe-area-inset-bottom)]">
        <ul className="grid grid-cols-3">
          {TABS.map(({ id, label, Icon }) => (
            <li key={id}>
              <button type="button" aria-current={tab === id ? "page" : undefined} onClick={() => setTab(id)} className={cn("flex min-h-14 w-full cursor-pointer flex-col items-center justify-center gap-0.5 text-sm font-semibold", tab === id ? "text-jeepney" : "text-ink-soft hover:text-ink")}>
                <Icon className="size-5" aria-hidden />
                {label}
              </button>
            </li>
          ))}
        </ul>
      </nav>
      )}
    </div>
  );
}
