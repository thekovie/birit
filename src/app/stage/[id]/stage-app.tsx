"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { LogoMark } from "@/components/brand/logo";
import { Button, buttonVariants } from "@/components/ui/button";
import { useStage } from "@/hooks/use-stage";
import type { StageSnapshot } from "@/lib/snapshot";
import { cn } from "@/lib/utils";
import { ErrorCard, Notice, QrScreen, TransitionScreen } from "./stage-screens";
import { useStagePlayer } from "./use-stage-player";

const songs = (n: number) => `${n} ${n === 1 ? "song" : "songs"}`;

function Bar({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("flex items-center justify-between gap-[3vh] overflow-hidden bg-surface px-[3vh] text-stage-sm", className)}>{children}</div>;
}

function announcement(snapshot: StageSnapshot, errorName: string | null): string {
  const { playback, current, next } = snapshot;
  if (errorName) return "This video couldn’t play. Preparing the next song.";
  const who = current ? `${current.performerName}, ${current.title ?? "YouTube video"}` : "";
  if (playback.state === "CALLED") return `Up next: ${who}.${next ? ` After that: ${next.performerName}.` : ""}`;
  if (playback.state === "LOADING") return `Loading ${who}.`;
  if (playback.state === "PLAYING") return `Now singing: ${who}.`;
  if (playback.state === "PAUSED") return "Paused.";
  if (playback.state === "BREAK") return "Taking a short break.";
  return "Waiting for songs.";
}

export function StageApp({ roomId, appUrl }: { roomId: string; appUrl: string }) {
  const { snapshot, stream, end, post } = useStage(roomId);
  const [started, setStarted] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const mount = useRef<HTMLDivElement>(null);
  const { show, needsTap, problem, countdown, errorCard, tap } = useStagePlayer({ snapshot, post, started, mount });

  useEffect(() => {
    if (!started) return;
    let lock: WakeLockSentinel | null = null;
    const acquire = () => {
      if (document.visibilityState === "visible") navigator.wakeLock?.request("screen").then((l) => (lock = l), () => {});
    };
    acquire();
    document.addEventListener("visibilitychange", acquire);
    return () => {
      document.removeEventListener("visibilitychange", acquire);
      void lock?.release();
    };
  }, [started]);

  function begin() {
    void document.documentElement.requestFullscreen?.().catch(() => {});
    setStarted(true);
    post("start").catch(() => setStartError("Couldn’t connect this screen. Check the connection and tap Start again."));
  }

  if (end === "replaced") {
    return <Shell><Notice title="This screen was replaced" body="Another screen took over." action={<Link href="/stage" className={cn(buttonVariants({ size: "lg" }), "min-h-[10vh] px-[6vh] text-(length:--text-stage-title)")}>Connect again</Link>} /></Shell>;
  }
  if (end === "disconnected") {
    return <Shell><Notice title="Disconnected by the host" body="" action={<Link href="/stage" className={cn(buttonVariants({ size: "lg" }), "min-h-[10vh] px-[6vh] text-(length:--text-stage-title)")}>Connect again</Link>} /></Shell>;
  }
  if (end === "closed") return <Shell><Notice title="This party has ended. Salamat!" body="" /></Shell>;
  if (!snapshot) return <Shell><p role="status" className="grid size-full place-items-center text-stage-title text-fg-muted">Loading…</p></Shell>;

  if (!started) {
    return (
      <Shell>
        <div className="flex size-full flex-col items-center justify-center gap-[4vh] px-[4vh] text-center">
          <LogoMark className="size-[14vh]" />
          <h1 className="text-stage-hero leading-tight">{snapshot.room.name}</h1>
          <Button autoFocus onClick={begin} className="min-h-[10vh] px-[6vh] text-(length:--text-stage-title)">
            Start the stage
          </Button>
          <p className="text-stage-bar text-fg-muted">Keep this tab open and visible.</p>
          {startError ? <p role="alert" className="text-stage-bar text-bad">{startError}</p> : null}
        </div>
      </Shell>
    );
  }

  const { playback, current, next, queueCount } = snapshot;
  const playing = !errorCard && (playback.state === "LOADING" || playback.state === "PLAYING" || playback.state === "PAUSED");
  const label = playback.state === "PAUSED" ? "⏸ Paused" : playback.state === "LOADING" || !show ? "Loading…" : "";
  const pill = problem ? "Reconnecting to YouTube…" : stream === "reconnecting" ? "Reconnecting…" : null;

  return (
    <Shell>
      <div role="status" aria-live="polite" className="sr-only">
        {announcement(snapshot, errorCard)}
      </div>
      {playing ? (
        <Bar className="h-[clamp(2.5rem,4.4vh,5rem)] border-b border-line">
          <span className="shrink-0 eyebrow text-stage-sm text-accent-ink">NOW SINGING</span>
          <strong className="max-w-[50%] shrink-0 truncate uppercase">{current?.performerName}</strong>
          <span className="flex min-w-0 flex-1 items-center justify-end gap-[2vh]">
            {label ? <span className="shrink-0 text-fg-muted">{label}</span> : null}
            <span className="min-w-0 flex-1 truncate text-right">{current?.title ?? "YouTube video"}</span>
          </span>
        </Bar>
      ) : null}
      <div className="stage-area relative min-h-0 flex-1">
        <div className={cn("absolute inset-0 grid place-items-center bg-black", !(playing && show) && "invisible")}>
          <div ref={mount} className="player-box" />
        </div>
        {playing && needsTap && !show ? (
          <div className="absolute inset-0 grid place-items-center">
            <Button size="lg" autoFocus onClick={tap} className="min-h-[8vh] px-[5vh] text-(length:--text-stage-title)">
              ▶ Tap to start
            </Button>
          </div>
        ) : null}
        {playing ? null : (
          <div className="absolute inset-0 bg-bg">
            {errorCard ? (
              <ErrorCard name={errorCard} />
            ) : playback.state === "CALLED" ? (
              <TransitionScreen snapshot={snapshot} countdown={countdown} />
            ) : playback.state === "BREAK" ? (
              <QrScreen snapshot={snapshot} appUrl={appUrl} heading="TAKING A SHORT BREAK" above="Reserve your next song!" line={`${songs(queueCount)} in queue`} />
            ) : (
              <QrScreen snapshot={snapshot} appUrl={appUrl} heading="WHO’S SINGING NEXT?" line="Scan to reserve your song" />
            )}
          </div>
        )}
      </div>
      {playing ? (
        <Bar className="h-[clamp(3rem,5.2vh,6rem)] border-t border-line">
          <span className="flex min-w-0 items-baseline gap-[2vh]">
            <span className="shrink-0 eyebrow text-stage-sm">UP NEXT</span>
            <span className="truncate">{next ? `${next.performerName.toUpperCase()} · ${next.title ?? "YouTube video"}` : "Nobody yet"}</span>
          </span>
          <span className="shrink-0 tabular text-fg-muted">{songs(queueCount)} remaining</span>
        </Bar>
      ) : null}
      {pill ? (
        <p role="status" className="fixed inset-x-0 bottom-[2vh] mx-auto w-fit rounded-md bg-primary px-[3vh] py-[1vh] text-stage-sm text-on-primary">
          {pill}
        </p>
      ) : null}
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return <main className="flex h-dvh flex-col overflow-hidden bg-bg">{children}</main>;
}
