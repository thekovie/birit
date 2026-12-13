"use client";

import { AlertTriangle, Coffee, Mic2, Pause, Play, RotateCcw, SkipForward } from "lucide-react";
import { useEffect, useState } from "react";
import { songTitle, Thumb } from "@/components/room/reservation-row";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import type { Mutate } from "@/hooks/use-room";
import { useServerNow } from "@/hooks/use-server-now";
import type { RoomSnapshot } from "@/lib/snapshot";

const NOT_RESPONDING_MS = 3000;

// At 320px the icon stacks over its label so three buttons fit one row.
const stack = "h-auto flex-col gap-0.5 px-1 py-1 min-[360px]:flex-row min-[360px]:gap-2 min-[360px]:px-3";

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

const STATE_LABEL = { CALLED: "Up next", LOADING: "Loading…", PLAYING: "▶ Playing", PAUSED: "⏸ Paused" } as const;

function hostNotice(snapshot: RoomSnapshot, unanswered: boolean): string | null {
  const { playback: pb, stageState } = snapshot;
  if (!pb) return null;
  if (pb.stage === "paired") return "Tap Start on the screen";
  if (pb.stage === "disconnected") return "Stage disconnected";
  if (stageState === "needs_tap") return "Stage needs a tap — tap Play on the screen";
  if (stageState === "config_error") return "Stage configuration problem";
  if (stageState === "player_error") return "Stage can’t load YouTube";
  return unanswered ? "Stage not responding" : null;
}

function Progress({ positionS, durationS }: { positionS: number; durationS: number }) {
  const shown = Math.min(positionS, durationS);
  return (
    <div className="mt-2 grid gap-1">
      <div role="progressbar" aria-label="Song progress" aria-valuemin={0} aria-valuemax={Math.round(durationS)} aria-valuenow={Math.round(shown)} aria-valuetext={`${clock(shown)} of ${clock(durationS)}`} className="h-1.5 overflow-hidden rounded-full bg-raise">
        <div className="h-full rounded-full bg-jeepney" style={{ width: `${(shown / durationS) * 100}%` }} />
      </div>
      <p className="led text-right text-sm text-ink-soft">
        {clock(shown)} / {clock(durationS)}
      </p>
    </div>
  );
}

export function NowCard({ snapshot, mutate, onConnect }: { snapshot: RoomSnapshot; mutate: Mutate; onConnect: () => void }) {
  const toast = useToast();
  const { playback: pb, queue, me, serverNow } = snapshot;
  const isHost = me.role === "HOST";
  const [pending, setPending] = useState<string | null>(null);
  const [lateFor, setLateFor] = useState<string | null>(null);
  const playing = pb?.state === "PLAYING";
  const now = useServerNow(serverNow, playing ? 1000 : null);

  const awaiting = pb?.commandId && pb.commandId !== pb.ackedCommandId ? pb : null;
  useEffect(() => {
    if (!awaiting?.commandId || awaiting.commandAt === null) return;
    const id = awaiting.commandId;
    const timer = setTimeout(() => setLateFor(id), Math.max(0, NOT_RESPONDING_MS - (serverNow - awaiting.commandAt)));
    return () => clearTimeout(timer);
  }, [awaiting?.commandId, awaiting?.commandAt, serverNow]);

  if (!pb) return null;
  const cur = queue.find((r) => r.id === pb.reservationId);
  const next = queue.find((r) => r.status === "PENDING" && r.pinnedNext);
  const waitingCount = queue.filter((r) => r.status === "PENDING").length;
  const live = Boolean(cur) && pb.state !== "IDLE" && pb.state !== "BREAK";
  const elapsed = playing ? pb.positionS + Math.max(0, now - pb.positionAt) / 1000 : pb.positionS;
  const notice = isHost ? hostNotice(snapshot, Boolean(awaiting) && lateFor === awaiting?.commandId) : null;
  const busy = pending !== null;

  async function send(path: string, body?: unknown) {
    setPending(path);
    try {
      await mutate(path, body);
    } catch (error) {
      toast.fail(error);
    } finally {
      setPending(null);
    }
  }
  const command = (kind: "skip" | "restart" | "pause" | "resume") => void send(`/playback/${kind}`, { reservationId: pb.reservationId });

  let status: string;
  if (pb.state === "BREAK") status = `${waitingCount} ${waitingCount === 1 ? "song" : "songs"} waiting`;
  else if (pb.stage === "connected") status = "Stage ready. Waiting for songs.";
  else if (pb.stage === "disconnected" && !isHost) status = "Stage reconnecting…";
  else if (pb.stage === "paired" && isHost) status = "Stage paired";
  else status = isHost ? "No stage connected" : "No one’s singing yet";

  const onBreak = pb.state === "BREAK";
  const Heading = onBreak ? Coffee : Mic2;

  return (
    <section aria-labelledby="now-title" className="spot rounded-lg border border-rule px-4 py-5 shadow-card">
      <div className="flex items-center justify-between gap-2">
        <h2 id="now-title" className="flex items-center gap-2 text-sm font-semibold tracking-wide text-jeepney">
          <Heading className="size-5" aria-hidden />
          {onBreak ? "ON BREAK" : "NOW SINGING"}
        </h2>
        {isHost && onBreak ? (
          <Button size="md" disabled={busy} onClick={() => void send("/playback/resume-break")}>
            <Play className="size-4" aria-hidden />
            Resume
          </Button>
        ) : null}
        {live && cur ? <span className="text-sm font-semibold">{STATE_LABEL[pb.state as keyof typeof STATE_LABEL]}</span> : null}
      </div>

      {live && cur ? (
        <div className="mt-3">
          <div className="flex items-center gap-3">
            <Thumb src={cur.thumbnailUrl} />
            <div className="min-w-0 flex-1">
              <p className="line-clamp-2 wrap-anywhere font-semibold">{songTitle(cur)}</p>
              <p className="truncate text-sm text-ink-soft">{cur.isMine ? <strong className="text-ink">You</strong> : cur.performerName}</p>
            </div>
          </div>
          {pb.state === "CALLED" ? <p className="mt-2 text-ink-soft">{cur.isMine ? "You" : cur.performerName} — getting ready</p> : null}
          {(pb.state === "PLAYING" || pb.state === "PAUSED") && pb.durationS ? <Progress positionS={elapsed} durationS={pb.durationS} /> : null}
          {!isHost && pb.stage === "disconnected" ? <p className="mt-2 text-sm text-ink-soft">Stage reconnecting…</p> : null}
          {isHost ? (
            <div className="mt-3 grid grid-cols-3 gap-2">
              <Button variant="outline" className={stack} disabled={busy} onClick={() => command("skip")}>
                <SkipForward className="size-4" aria-hidden />
                Skip
              </Button>
              <Button variant="outline" className={stack} disabled={busy || (pb.state !== "PLAYING" && pb.state !== "PAUSED")} onClick={() => command("restart")}>
                <RotateCcw className="size-4" aria-hidden />
                Restart
              </Button>
              {pb.state === "PAUSED" ? (
                <Button className={stack} disabled={busy} onClick={() => command("resume")}>
                  <Play className="size-4" aria-hidden />
                  Resume
                </Button>
              ) : (
                <Button variant="outline" className={stack} disabled={busy || pb.state !== "PLAYING"} onClick={() => command("pause")}>
                  <Pause className="size-4" aria-hidden />
                  Pause
                </Button>
              )}
            </div>
          ) : null}
          {isHost ? (
            <Button variant="ghost" className="mt-2" disabled={busy || pb.breakPending} onClick={() => void send("/playback/break")}>
              <Coffee className="size-4" aria-hidden />
              Take a break
            </Button>
          ) : null}
          {pb.breakPending ? (
            <p className="mt-2 flex flex-wrap items-center gap-2 text-sm text-ink-soft">
              Break after this song
              {isHost ? (
                <Button size="md" variant="ghost" disabled={busy} onClick={() => void send("/playback/resume-break")}>
                  Cancel break
                </Button>
              ) : null}
            </p>
          ) : null}
          {next ? <p className="mt-2 text-sm text-ink-soft">Next after {cur.performerName}: {next.performerName}</p> : null}
        </div>
      ) : (
        <div className="mt-2">
          <p className={onBreak ? "text-ink-soft" : "text-2xl font-bold font-display"}>{status}</p>
          {isHost && (pb.stage === "none" || pb.stage === "disconnected") ? (
            <Button className="mt-3" onClick={onConnect}>
              Connect a stage
            </Button>
          ) : null}
          {isHost && pb.state === "IDLE" && pb.stage === "connected" ? (
            <Button variant="ghost" className="mt-2" disabled={busy} onClick={() => void send("/playback/break")}>
              <Coffee className="size-4" aria-hidden />
              Take a break
            </Button>
          ) : null}
        </div>
      )}
      {notice ? (
        <p role="status" className="mt-3 flex items-center gap-2 text-sm text-warn">
          <AlertTriangle className="size-4 shrink-0" aria-hidden />
          {notice}
        </p>
      ) : null}
    </section>
  );
}
