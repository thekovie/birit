"use client";

import type { CSSProperties } from "react";
import { Volume2, VolumeX } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

const unit = (n: number, word: string) => (n === 0 ? "" : `${n} ${word}${n === 1 ? "" : "s"}`);
const spoken = (s: number) => [unit(Math.floor(s / 60), "minute"), unit(Math.floor(s % 60), "second")].filter(Boolean).join(" ") || "0 seconds";

// 44px tall hit area around the 6px track, like the bar it replaces.
const range = "bar-range h-11 w-full cursor-pointer disabled:cursor-default disabled:opacity-45";

/** Runs `onCommit` with the value the slider was released on; while held (or until the send finishes) the thumb shows that value. */
function useRelease<T>(onCommit: (value: T) => Promise<void>) {
  const [held, setHeld] = useState<T | null>(null);
  const commit = async () => {
    if (held === null) return;
    try {
      await onCommit(held);
    } finally {
      setHeld(null);
    }
  };
  return { held, setHeld, release: () => void commit() };
}

/** Host-only scrubber: drag, then release to send one seek (the bar follows the stage again once it answers). */
export function SeekBar({ positionS, durationS, disabled, onSeek }: { positionS: number; durationS: number; disabled: boolean; onSeek: (positionS: number) => Promise<void> }) {
  const { held, setHeld, release } = useRelease<number>(onSeek);
  const shown = Math.min(held ?? positionS, durationS);
  return (
    <div className="mt-1 grid">
      <input
        type="range"
        aria-label="Song position"
        min={0}
        max={Math.floor(durationS)}
        step={1}
        value={Math.floor(shown)}
        style={{ "--fill": `${(shown / durationS) * 100}%` } as CSSProperties}
        disabled={disabled}
        aria-valuetext={`${spoken(shown)} of ${spoken(durationS)}`}
        className={range}
        onChange={(e) => setHeld(Number(e.target.value))}
        onPointerUp={release}
        onPointerCancel={release}
        onKeyUp={release}
        onBlur={release}
      />
      <p className="pointer-events-none -mt-2 tabular text-right text-sm text-fg-muted">
        {clock(shown)} / {clock(durationS)}
      </p>
    </div>
  );
}

/** Host-only volume and mute for the stage's player. */
export function VolumeRow({ volume, muted, disabled, onVolume, onMute }: { volume: number; muted: boolean; disabled: boolean; onVolume: (level: number) => Promise<void>; onMute: (muted: boolean) => Promise<void> }) {
  const { held, setHeld, release } = useRelease<number>(onVolume);
  const Icon = muted || volume === 0 ? VolumeX : Volume2;
  return (
    <div className="mt-3 flex items-center gap-2">
      <Icon className="size-5 shrink-0 text-fg-muted" aria-hidden />
      <input
        type="range"
        aria-label="Volume"
        min={0}
        max={100}
        step={5}
        value={held ?? volume}
        style={{ "--fill": `${held ?? volume}%`, "--fill-color": "var(--fg-muted)" } as CSSProperties}
        disabled={disabled}
        aria-valuetext={`${held ?? volume} percent`}
        className={cn(range, muted && "opacity-45")}
        onChange={(e) => setHeld(Number(e.target.value))}
        onPointerUp={release}
        onPointerCancel={release}
        onKeyUp={release}
        onBlur={release}
      />
      <Button size="md" variant="outline" aria-pressed={muted} disabled={disabled} className="aria-pressed:border-fg aria-pressed:bg-fg/10" onClick={() => void onMute(!muted)}>
        <VolumeX className="size-4" aria-hidden />
        Mute
      </Button>
    </div>
  );
}
