"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { useStage } from "@/hooks/use-stage";
import { loadYouTubeApi } from "@/lib/load-youtube-api";
import { failsAtOnce, resumeSeconds } from "@/lib/playback";
import type { StageSnapshot } from "@/lib/snapshot";

const READY_MS = 10_000;
const NO_PLAY_MS = 20_000;
const ERROR_CARD_MS = 4000;
const HEARTBEAT_MS = 15_000;
const POSITION_MS = 10_000;
const BUFFERING_MS = 1500;
const RESTART_ACK_S = 3;
const SEEK_ACK_S = 3;
const ACK_RETRY_MS = [300, 800, 1500];
const PLAYER_RETRY_MS = [5000, 10_000, 30_000];
const YT_STATE = { ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3 } as const;

type Post = ReturnType<typeof useStage>["post"];

const awaiting = (pb: StageSnapshot["playback"]) => pb.commandId !== null && pb.commandId !== pb.ackedCommandId;

/** Volume and mute live on the server row; the player is made to match (volume is per player, so this runs after every load too). */
function syncAudio(p: YtPlayer, pb: StageSnapshot["playback"]) {
  if (pb.volume !== undefined && Math.abs(p.getVolume() - pb.volume) > 1) p.setVolume(pb.volume);
  if (pb.muted !== undefined && p.isMuted() !== pb.muted) (pb.muted ? p.mute : p.unMute).call(p);
}

const runKey = (pb: StageSnapshot["playback"]) => (pb.reservationId ? `${pb.reservationId}:${pb.runNo}` : null);

/**
 * Makes the YouTube player match the server's playback row and tells the server what the player does.
 * Only `loadVideoById` is used (never a playlist); the player is stopped and hidden whenever a run ends.
 */
export function useStagePlayer({ snapshot, post, started, mount }: { snapshot: StageSnapshot | null; post: Post; started: boolean; mount: RefObject<HTMLDivElement | null> }) {
  const player = useRef<YtPlayer | null>(null);
  const latest = useRef(snapshot);
  const loaded = useRef<{ key: string; runNo: number; reservationId: string; pauseOnStart: boolean } | null>(null);
  const applied = useRef<string | null>(null);
  const stall = useRef<ReturnType<typeof setTimeout>>(undefined);
  const failedKey = useRef<string | null>(null);
  const noPlay = useRef<ReturnType<typeof setTimeout>>(undefined);
  const retried = useRef(new Set<string>());
  const acked = useRef<string | null>(null);
  const [ready, setReady] = useState(false);
  const [show, setShow] = useState(false);
  const [needsTap, setNeedsTap] = useState(false);
  const [problem, setProblem] = useState(false);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [due, setDue] = useState<string | null>(null);
  const [errorCard, setErrorCard] = useState<string | null>(null);
  const [configKey, setConfigKey] = useState<string | null>(null);

  const report = useCallback(
    (body: Record<string, unknown>) => post("report", { runNo: loaded.current?.runNo ?? latest.current?.playback.runNo ?? 0, ...body }).catch(() => {}),
    [post],
  );

  const stopAndHide = useCallback(() => {
    clearTimeout(noPlay.current);
    clearTimeout(stall.current);
    if (loaded.current) player.current?.stopVideo();
    loaded.current = null;
    setShow(false);
    setNeedsTap(false);
  }, []);

  // The one place that decides a command may be acknowledged: the player already matches the state it asked for.
  const tryAck = useCallback(() => {
    const snap = latest.current;
    if (!snap) return;
    const { commandId, ackedCommandId, state, commandKind, positionS } = snap.playback;
    if (!commandId || commandId === ackedCommandId || acked.current === commandId) return;
    const playerState = player.current?.getPlayerState();
    const time = player.current?.getCurrentTime() ?? 0;
    if (commandKind === "restart" && state === "PLAYING" && time >= RESTART_ACK_S) return;
    if (commandKind === "seek" && Math.abs(time - positionS) >= SEEK_ACK_S) return;
    const matched = state === "PLAYING" ? playerState === YT_STATE.PLAYING : state === "PAUSED" ? playerState === YT_STATE.PAUSED : state === "LOADING" ? loaded.current?.key === runKey(snap.playback) : true;
    if (!matched) return;
    acked.current = commandId;
    post("ack", { commandId }).catch(() => {});
  }, [post]);

  const fail = useCallback(
    (code: number | "timeout") => {
      const run = loaded.current;
      clearTimeout(noPlay.current);
      if (!run) return;
      // 153 is this screen's own setup: tell the server (it holds the queue) and leave the song in place.
      if (code === 153) {
        setConfigKey(run.key);
        return void report({ kind: "error", code });
      }
      // Permanent codes fail at once; anything else gets one reload, which the server starts as a new run.
      const final = failsAtOnce(code) || retried.current.has(run.reservationId);
      retried.current.add(run.reservationId);
      void report({ kind: "error", code });
      player.current?.stopVideo();
      setShow(false);
      if (!final) return;
      failedKey.current = run.key;
      setErrorCard(latest.current?.current?.performerName ?? "The singer");
      setTimeout(() => setErrorCard(null), ERROR_CARD_MS);
    },
    [report],
  );

  const armTimeout = useCallback(() => {
    clearTimeout(noPlay.current);
    noPlay.current = setTimeout(() => fail("timeout"), NO_PLAY_MS);
  }, [fail]);

  const onState = useCallback(
    (state: number) => {
      const snap = latest.current;
      const run = loaded.current;
      const p = player.current;
      if (!snap || !run || !p || run.key !== runKey(snap.playback)) return;
      const pb = snap.playback;
      clearTimeout(stall.current);
      if (state === YT_STATE.PLAYING) {
        clearTimeout(noPlay.current);
        setNeedsTap(false);
        setConfigKey(null);
        // A reload of a paused song starts playing on its own: stop it once, without telling the server.
        if (run.pauseOnStart || (pb.state === "PAUSED" && awaiting(pb))) {
          run.pauseOnStart = false;
          return p.pauseVideo();
        }
        syncAudio(p, pb);
        setShow(true);
        // Any other play is real (the viewer clicked the video): report it so the server follows the player.
        void report({ kind: "playing", positionS: p.getCurrentTime(), durationS: p.getDuration() || undefined });
      } else if (state === YT_STATE.PAUSED) {
        if (pb.state === "PLAYING" && !awaiting(pb)) void report({ kind: "paused", positionS: p.getCurrentTime() });
      } else if (state === YT_STATE.BUFFERING) {
        stall.current = setTimeout(() => {
          if (player.current?.getPlayerState() === YT_STATE.BUFFERING) void report({ kind: "buffering" });
        }, BUFFERING_MS);
      } else if (state === YT_STATE.ENDED) {
        const positionS = p.getDuration() || p.getCurrentTime();
        p.stopVideo();
        setShow(false);
        void report({ kind: "ended", positionS });
      }
      tryAck();
    },
    [report, tryAck],
  );

  // The player's callbacks are bound once, at creation: they call through these refs to see the latest closures.
  const onStateRef = useRef(onState);
  const failRef = useRef(fail);
  useEffect(() => {
    onStateRef.current = onState;
    failRef.current = fail;
  });

  // Creating the player (and loading YouTube's script) retries for as long as it fails; the song itself stays untouched.
  useEffect(() => {
    if (!started || !mount.current) return;
    let alive = true;
    const host = mount.current;
    const notice = (kind: string) => post("report", { runNo: latest.current?.playback.runNo ?? 0, kind }).catch(() => {});
    const create = () =>
      new Promise<YtPlayer>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("The player never got ready.")), READY_MS);
        host.replaceChildren();
        const slot = document.createElement("div");
        host.append(slot);
        new window.YT!.Player(slot, {
          width: "100%",
          height: "100%",
          playerVars: { rel: 0, playsinline: 1, autoplay: 1, controls: 0, disablekb: 1, fs: 0, enablejsapi: 1, origin: window.location.origin },
          events: {
            onReady: (event) => {
              clearTimeout(timer);
              resolve(event.target);
            },
            onStateChange: (event) => onStateRef.current(event.data),
            onError: (event) => failRef.current(event.data),
            onAutoplayBlocked: () => {
              clearTimeout(noPlay.current);
              setNeedsTap(true);
              void notice("needs_tap");
            },
          },
        });
      });
    void (async () => {
      for (let attempt = 0; alive; attempt++) {
        try {
          await Promise.race([loadYouTubeApi(), new Promise((_, reject) => setTimeout(() => reject(new Error("The player script is slow.")), READY_MS))]);
          const next = await create();
          if (!alive) return;
          player.current = next;
          setProblem(false);
          setReady(true);
          if (attempt > 0) void notice("player_ok");
          return;
        } catch {
          setProblem(true);
          void notice("player_error");
          await new Promise((r) => setTimeout(r, PLAYER_RETRY_MS[Math.min(attempt, PLAYER_RETRY_MS.length - 1)]));
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [started, mount, post]);

  const key = snapshot ? runKey(snapshot.playback) : null;
  const calledKey = snapshot?.playback.state === "CALLED" ? key : null;
  const countdownS = snapshot?.countdownS ?? 0;

  // Transition countdown is local to this screen; 0 seconds goes straight to loading.
  useEffect(() => {
    if (!started || !calledKey || errorCard) return;
    let left = countdownS;
    let timer: ReturnType<typeof setInterval> | undefined;
    const tick = () => {
      if (left <= 0) {
        clearInterval(timer);
        setCountdown(null);
        setDue(calledKey);
      } else setCountdown(left);
      left -= 1;
    };
    const first = setTimeout(() => {
      tick();
      timer = setInterval(tick, 1000);
    }, 0);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      setCountdown(null);
    };
  }, [started, calledKey, countdownS, errorCard]);

  useEffect(() => {
    latest.current = snapshot;
    if (!started || !snapshot) return;
    const { playback: pb, current } = snapshot;
    const p = player.current;
    if (!key || !current || pb.state === "IDLE" || pb.state === "BREAK") {
      if (loaded.current) stopAndHide();
      tryAck();
      return;
    }
    const run = loaded.current;
    const fresh = awaiting(pb) && applied.current !== pb.commandId;
    if (p && ready && run && fresh && pb.commandKind === "restart" && run.reservationId === pb.reservationId && run.key !== key) {
      // Restart is a seek on the same player: adopt the new run number, no reload, no Loading screen.
      applied.current = pb.commandId;
      loaded.current = { ...run, key, runNo: pb.runNo, pauseOnStart: false };
      p.seekTo(0, true);
      p.playVideo();
      for (const ms of ACK_RETRY_MS) setTimeout(tryAck, ms);
    } else {
      if (run && run.key !== key) stopAndHide();
      const unloaded = loaded.current?.key !== key;
      if (unloaded && p && ready && pb.reservationId && failedKey.current !== key) {
        const next = { key, runNo: pb.runNo, reservationId: pb.reservationId, pauseOnStart: pb.state === "PAUSED" };
        if (pb.state === "CALLED") {
          if (due === key) {
            loaded.current = next;
            void report({ kind: "loading" });
            p.loadVideoById(current.videoId);
            syncAudio(p, pb);
            armTimeout();
          }
        } else {
          loaded.current = next;
          applied.current = pb.commandId;
          if (pb.state === "LOADING") p.loadVideoById(current.videoId);
          else p.loadVideoById({ videoId: current.videoId, startSeconds: resumeSeconds(pb, snapshot.serverNow) });
          syncAudio(p, pb);
          armTimeout();
        }
      } else if (p && !unloaded) {
        const playerState = p.getPlayerState();
        // Only an unacknowledged host command overrides the player; otherwise the player's own state is reported (see onState).
        if (awaiting(pb) && pb.state === "PAUSED" && playerState === YT_STATE.PLAYING) p.pauseVideo();
        else if (awaiting(pb) && pb.state === "PLAYING" && playerState === YT_STATE.PAUSED) p.playVideo();
        if (fresh && pb.commandKind === "seek") {
          applied.current = pb.commandId;
          p.seekTo(pb.positionS, true);
          for (const ms of ACK_RETRY_MS) setTimeout(tryAck, ms);
        }
        syncAudio(p, pb);
      }
    }
    tryAck();
  }, [snapshot, started, ready, key, due, report, armTimeout, stopAndHide, tryAck]);

  // Heartbeat keeps the lease (a stage the server already flagged says Start again); position is for a reload.
  useEffect(() => {
    if (!started) return;
    const beat = setInterval(() => {
      post<{ connected: boolean }>("heartbeat").then((r) => (r.connected ? null : post("start")), () => {});
    }, HEARTBEAT_MS);
    const where = setInterval(() => {
      const run = loaded.current;
      const p = player.current;
      const state = latest.current?.playback.state;
      if (!run || !p || (state !== "PLAYING" && state !== "PAUSED")) return;
      void post("position", { runNo: run.runNo, positionS: p.getCurrentTime(), durationS: p.getDuration() || undefined }).catch(() => {});
    }, POSITION_MS);
    return () => {
      clearInterval(beat);
      clearInterval(where);
    };
  }, [started, post]);

  const tap = useCallback(() => {
    setNeedsTap(false);
    player.current?.playVideo();
    armTimeout();
  }, [armTimeout]);

  const configError = configKey !== null && configKey === key;
  return { show, needsTap, problem, countdown, errorCard, configError, tap };
}
