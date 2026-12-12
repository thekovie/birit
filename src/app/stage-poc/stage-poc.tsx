"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { parseYouTubeUrl } from "@/lib/youtube";

/** The IFrame Player's state codes and error codes (https://developers.google.com/youtube/iframe_api_reference). */
const STATES: Record<number, string> = { [-1]: "UNSTARTED", 0: "ENDED", 1: "PLAYING", 2: "PAUSED", 3: "BUFFERING", 5: "CUED" };
const ERRORS: Record<number, string> = {
  2: "invalid video id",
  5: "HTML5 player error",
  100: "video not found or private",
  101: "embedding not allowed",
  150: "embedding not allowed",
  153: "embedding not allowed (missing referrer)",
};
const ENDED = 0;

interface YtPlayer {
  loadVideoById: (id: string) => void;
}
interface YtApi {
  Player: new (el: HTMLElement, options: Record<string, unknown>) => YtPlayer;
}
declare global {
  interface Window {
    YT?: YtApi;
    onYouTubeIframeAPIReady?: () => void;
  }
}

/**
 * Proof of concept for the stage (TV) page: does the YouTube embed play on this device? Start is a tap, so
 * autoplay and the wake lock are allowed. Every player state and error is logged on screen with a time.
 */
export function StagePoc() {
  const mount = useRef<HTMLDivElement>(null);
  const player = useRef<YtPlayer | null>(null);
  const [started, setStarted] = useState(false);
  const [ended, setEnded] = useState(false);
  const [input, setInput] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [lines, setLines] = useState<string[]>([]);

  const log = (text: string) => setLines((old) => [`${new Date().toLocaleTimeString()}  ${text}`, ...old].slice(0, 60));

  async function wakeLock() {
    try {
      await navigator.wakeLock.request("screen");
      log("wake lock granted");
    } catch (error) {
      log(`wake lock refused: ${error instanceof Error ? error.message : "unsupported"}`);
    }
  }

  function create() {
    if (!window.YT || !mount.current) return;
    player.current = new window.YT.Player(mount.current, {
      width: "100%",
      height: "100%",
      playerVars: { rel: 0, playsinline: 1, autoplay: 1, origin: window.location.origin },
      events: {
        onReady: () => log("player ready"),
        onStateChange: (event: { data: number }) => {
          log(`state ${event.data} ${STATES[event.data] ?? "?"}`);
          setEnded(event.data === ENDED);
        },
        onError: (event: { data: number }) => log(`error ${event.data} ${ERRORS[event.data] ?? "unknown"}`),
      },
    });
  }

  function start() {
    setStarted(true);
    void wakeLock();
    if (window.YT?.Player) return create();
    window.onYouTubeIframeAPIReady = create;
    const script = document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    script.onerror = () => log("could not load the YouTube player script");
    document.head.append(script);
    log("loading player script");
  }

  function play(event: React.FormEvent) {
    event.preventDefault();
    const parsed = parseYouTubeUrl(input);
    if (!parsed.ok) return setProblem(`Not a playable link (${parsed.reason}).`);
    setProblem(null);
    setEnded(false);
    log(`load ${parsed.videoId}`);
    // loadVideoById only: a playlist link must never start a playlist.
    player.current?.loadVideoById(parsed.videoId);
  }

  return (
    <main className="mx-auto grid min-h-dvh max-w-3xl content-start gap-4 px-4 py-6">
      <h1 className="text-3xl">Stage test</h1>
      {!started ? (
        <Button size="lg" onClick={start}>
          Start
        </Button>
      ) : null}
      <div className={started && !ended ? "aspect-video w-full overflow-hidden rounded-lg bg-black" : "hidden"}>
        <div ref={mount} />
      </div>
      {ended ? <p className="rounded-lg bg-panel px-4 py-6 text-center text-xl font-bold font-display">Song finished</p> : null}
      <form onSubmit={play} className="grid gap-2">
        <Label htmlFor="poc-url">YouTube link</Label>
        <Input id="poc-url" value={input} onChange={(e) => setInput(e.target.value)} inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="https://www.youtube.com/watch?v=…" disabled={!started} />
        {problem ? (
          <p role="alert" className="text-sm text-bad">
            {problem}
          </p>
        ) : null}
        <Button type="submit" disabled={!started || !input.trim()}>
          Play
        </Button>
      </form>
      <section aria-labelledby="log-title">
        <h2 id="log-title" className="text-xl">
          Log
        </h2>
        <ol aria-live="off" className="led mt-2 max-h-72 overflow-y-auto rounded-lg bg-panel p-3 text-sm" data-testid="poc-log">
          {lines.length === 0 ? <li className="text-ink-soft">Nothing yet. Tap Start.</li> : lines.map((line, i) => <li key={`${i}-${line}`}>{line}</li>)}
        </ol>
      </section>
    </main>
  );
}
