"use client";

import { Home, ListMusic, Search, Users } from "lucide-react";
import { useState } from "react";
import { LogoMark } from "@/components/brand/logo";
import { ConnectionPill } from "@/components/room/connection-pill";
import { ConnectStageSheet } from "@/components/room/connect-stage-sheet";
import { FailedStrip } from "@/components/room/failed-strip";
import { GuestsTab } from "@/components/room/guests-tab";
import { InviteSheet } from "@/components/room/invite-sheet";
import { MenuSheet } from "@/components/room/menu-sheet";
import { HomeTab } from "@/components/room/home-tab";
import { QueueTab } from "@/components/room/queue-tab";
import { ReplaceFlow } from "@/components/room/replace-flow";
import { SettingsSheet } from "@/components/room/settings-sheet";
import { SongbookTab } from "@/components/room/songbook-tab";
import { ToastProvider } from "@/components/ui/toast";
import { useOnline } from "@/hooks/use-online";
import { useRoom } from "@/hooks/use-room";
import type { RoomSnapshot } from "@/lib/snapshot";
import { cn } from "@/lib/utils";
import { LeftRoom } from "./left-room";

const TABS = [
  { id: "home", label: "Home", Icon: Home },
  { id: "songbook", label: "Songbook", Icon: Search },
  { id: "queue", label: "Queue", Icon: ListMusic },
  { id: "guests", label: "Guests", Icon: Users },
] as const;
type Tab = (typeof TABS)[number]["id"];
const GUEST_TABS = TABS.filter((t) => t.id !== "guests");

function Empty({ title, body }: { title: string; body: string }) {
  return (
    <div className="rounded-md border border-dashed border-line px-4 py-8 text-center">
      <p className="text-xl font-bold font-display">{title}</p>
      <p className="mt-1 text-sm text-fg-muted">{body}</p>
    </div>
  );
}

export function RoomView({ initial, appUrl }: { initial: RoomSnapshot; appUrl: string }) {
  const { snapshot, stream, revoked, mutate } = useRoom(initial);
  const online = useOnline();
  const [tab, setTab] = useState<Tab>("home");
  const [connecting, setConnecting] = useState(false);
  const [replacingId, setReplacingId] = useState<string | null>(null);
  const [settings, setSettings] = useState(false);
  if (revoked) return <LeftRoom roomId={snapshot.room.id} reason={revoked} />;
  if (snapshot.room.status === "CLOSED") return <LeftRoom roomId={snapshot.room.id} reason="closed" isHost={snapshot.me.role === "HOST"} />;

  const { room, me, presence } = snapshot;
  const isHost = me.role === "HOST";
  const waiting = me.approval === "PENDING";
  const tabs = isHost ? TABS : GUEST_TABS;
  const pendingGuests = isHost ? snapshot.participants.filter((p) => p.approval === "PENDING").length : 0;
  const invite = (label?: string) => <InviteSheet appUrl={appUrl} code={room.code} partyName={room.name} people={presence} onRegenerate={() => mutate("/invite/regenerate")} label={label} />;

  return (
    <ToastProvider>
    <div className="mx-auto flex h-dvh max-w-lg flex-col">
      <header className="flex items-center gap-2 border-b border-line px-4 pt-[calc(env(safe-area-inset-top)+0.5rem)] pb-2">
        <LogoMark className="size-8" />
        <div className="min-w-0 flex-1">
          <h1 className="line-clamp-2 break-words text-xl leading-tight">{room.name}</h1>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-fg-muted">
            <span data-testid="room-code" className="tabular rounded-sm bg-surface px-2 font-semibold tracking-[0.08em] text-fg">{room.code}</span>
            <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-sm bg-ok-wash px-2 text-ok" data-testid="live-pill">
              <span aria-hidden className="size-1.5 rounded-full bg-ok" />
              Live
            </span>
            {waiting ? null : <span data-testid="presence" className="whitespace-nowrap">{presence} here</span>}
          </p>
        </div>
        {isHost ? invite() : null}
        <MenuSheet roomId={room.id} name={me.name} role={me.role} host={isHost ? { stage: snapshot.playback?.stage, onStage: () => setConnecting(true), onSettings: () => setSettings(true), mutate } : undefined} />
      </header>

      <div className="px-4">
        <ConnectionPill online={online} stream={stream} />
      </div>

      {waiting ? null : <FailedStrip snapshot={snapshot} onReplace={setReplacingId} onView={() => setTab("queue")} />}

      <main className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4">
        {waiting ? (
          <Empty title="Waiting for the host" body="The host will let you in shortly. This page updates by itself." />
        ) : tab === "home" ? (
          <HomeTab snapshot={snapshot} mutate={mutate} onReserve={() => setTab("songbook")} onConnect={() => setConnecting(true)} onQueue={() => setTab("queue")} />
        ) : tab === "songbook" ? (
          <SongbookTab snapshot={snapshot} mutate={mutate} />
        ) : tab === "guests" && isHost ? (
          <GuestsTab snapshot={snapshot} mutate={mutate} invite={invite("Invite guests")} />
        ) : (
          <QueueTab snapshot={snapshot} mutate={mutate} />
        )}
      </main>

      {isHost ? <SettingsSheet open={settings} onOpenChange={setSettings} snapshot={snapshot} mutate={mutate} /> : null}
      {isHost && snapshot.playback ? <ConnectStageSheet open={connecting} onOpenChange={setConnecting} host={new URL(appUrl).host} link={snapshot.playback.stage} mutate={mutate} /> : null}
      <ReplaceFlow row={snapshot.queue.find((r) => r.id === replacingId) ?? null} roomId={room.id} me={me} people={snapshot.participants} mutate={mutate} onClose={() => setReplacingId(null)} />

      {waiting ? null : (
      <nav aria-label="Party" className="border-t border-line bg-surface pb-[env(safe-area-inset-bottom)]">
        <ul className={cn("grid", isHost ? "grid-cols-4" : "grid-cols-3")}>
          {tabs.map(({ id, label, Icon }) => (
            <li key={id}>
              <button type="button" aria-current={tab === id ? "page" : undefined} onClick={() => setTab(id)} className={cn("flex min-h-14 w-full cursor-pointer flex-col items-center justify-center gap-0.5 text-sm font-semibold", tab === id ? "text-accent-ink" : "text-fg-muted hover:text-fg")}>
                <span className="relative">
                  <Icon className="size-5" aria-hidden />
                  {id === "guests" && pendingGuests ? (
                    <span aria-hidden data-testid="pending-badge" className="absolute -top-1.5 left-3.5 min-w-4.5 rounded-full bg-primary px-1 text-center text-xs leading-4.5 text-on-primary">
                      {pendingGuests}
                    </span>
                  ) : null}
                </span>
                {label}
                {id === "guests" && pendingGuests ? <span className="sr-only">, {pendingGuests} waiting</span> : null}
              </button>
            </li>
          ))}
        </ul>
      </nav>
      )}
    </div>
    </ToastProvider>
  );
}
