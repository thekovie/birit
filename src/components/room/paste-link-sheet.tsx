"use client";

import { ClipboardPaste, ExternalLink } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { songTitle } from "@/components/room/reservation-row";
import { useReserve, type Existing } from "@/components/room/use-reserve";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerContent, DrawerDescription, SheetHeader } from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorText, useToast } from "@/components/ui/toast";
import { useAttempt } from "@/hooks/use-attempt";
import type { Mutate } from "@/hooks/use-room";
import { api } from "@/lib/api-client";
import type { RoomSnapshot } from "@/lib/snapshot";

const CHECK_DEBOUNCE_MS = 500;
const NEW_PERSON = "__new";
export const FIND_ON_YOUTUBE = "https://www.youtube.com/results?search_query=karaoke";

interface VideoCheck {
  videoId: string;
  title?: string;
  channel?: string;
  thumbnailUrl: string;
  status: "ok" | "invalid" | "gone" | "embed_off" | "unknown";
  duplicateOf?: Existing;
  inCatalog: boolean;
}
type CheckState = { phase: "idle" } | { phase: "checking" } | { phase: "error"; message: string } | { phase: "ready"; data: VideoCheck; existing: Existing | null };

const STATUS_NOTE: Partial<Record<VideoCheck["status"], string>> = {
  embed_off: "This video may not allow playing outside YouTube.",
  unknown: "We couldn’t load details — the video may still play.",
};
const BLOCKED_NOTE: Partial<Record<VideoCheck["status"], string>> = {
  invalid: "That link doesn’t point to a video.",
  gone: "This video looks private or removed. Try another link.",
};

interface SheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  roomId: string;
  me: RoomSnapshot["me"];
  people: RoomSnapshot["participants"];
  mutate: Mutate;
  /** Swap the video of a song already in the queue instead of reserving a new one. */
  replace?: { id: string; title: string };
}

/** Paste a YouTube link, see what it is, reserve it. One sheet: the preview appears inline under the field. */
export function PasteLinkSheet({ open, onOpenChange, ...rest }: SheetProps) {
  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent aria-describedby="paste-help">
        <PasteBody close={() => onOpenChange(false)} {...rest} />
      </DrawerContent>
    </Drawer>
  );
}

function PasteBody({ close, roomId, me, people, mutate, replace }: Omit<SheetProps, "open" | "onOpenChange"> & { close: () => void }) {
  const toast = useToast();
  const send = useAttempt(mutate);
  const { reserve, busy: reserving } = useReserve(mutate);
  const field = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const seq = useRef(0);
  const [url, setUrl] = useState("");
  const [check, setCheck] = useState<CheckState>({ phase: "idle" });
  const [who, setWho] = useState("");
  const [newName, setNewName] = useState("");
  const [contribute, setContribute] = useState(false);
  const [details, setDetails] = useState(false);
  const [note, setNote] = useState({ title: "", artist: "", version: "" });
  const [error, setError] = useState<string | null>(null);
  const [replacing, setReplacing] = useState(false);
  const isHost = me.role === "HOST";
  const busy = reserving || replacing;

  useEffect(() => () => clearTimeout(timer.current), []);

  function change(value: string) {
    clearTimeout(timer.current);
    const text = value.trim();
    const mine = (seq.current += 1);
    setUrl(value);
    setError(null);
    if (!text) {
      setCheck({ phase: "idle" });
      return;
    }
    setCheck({ phase: "checking" });
    timer.current = setTimeout(async () => {
      try {
        const data = await api<VideoCheck>(`/api/rooms/${roomId}/video-check`, { method: "POST", body: { url: text } });
        if (mine === seq.current) setCheck({ phase: "ready", data, existing: data.duplicateOf ?? null });
      } catch (e) {
        if (mine === seq.current) setCheck({ phase: "error", message: errorText(e) });
      }
    }, CHECK_DEBOUNCE_MS);
  }

  async function paste() {
    try {
      change(await navigator.clipboard.readText());
    } catch {
      field.current?.focus();
    }
  }

  async function submit() {
    if (check.phase !== "ready") return;
    const { data, existing } = check;
    const allowDuplicate = existing ? true : undefined;
    setError(null);
    if (replace) {
      setReplacing(true);
      try {
        await send(`/reservations/${replace.id}/replace`, { videoId: data.videoId, allowDuplicate });
        toast.show("Video replaced");
        close();
      } catch (e) {
        setError(errorText(e));
      } finally {
        setReplacing(false);
      }
      return;
    }
    const extra = contribute ? { contribute: { title: note.title.trim(), artist: note.artist.trim(), version: note.version.trim() } } : {};
    const person = who === NEW_PERSON ? { newPerformerName: newName.trim() } : who ? { performerId: who } : {};
    const outcome = await reserve({ videoId: data.videoId, allowDuplicate, ...person, ...extra }, data.title ?? "Song");
    if (outcome.status === "ok") close();
    else if (outcome.status === "duplicate") setCheck({ ...check, existing: outcome.existing ?? { id: "", title: null, performerName: "Someone" } });
    else if (outcome.error) setError(errorText(outcome.error));
  }

  const ready = check.phase === "ready" ? check : null;
  const blocked = ready ? BLOCKED_NOTE[ready.data.status] : undefined;
  const needsName = !replace && who === NEW_PERSON && !newName.trim();
  const label = replace ? "Replace video" : ready?.existing ? "Reserve anyway" : "Reserve song";
  const singers = people.filter((p) => p.approval === "APPROVED" && p.id !== me.participantId);

  return (
    <>
      <SheetHeader>{replace ? "Replace video" : "Reserve a song"}</SheetHeader>
      {replace ? <p className="line-clamp-2 wrap-anywhere text-fg-muted">{replace.title}</p> : null}
      <div className="mt-3 grid gap-2">
        <Label htmlFor="paste-url">YouTube video link</Label>
        <div className="flex gap-2">
          <Input ref={field} id="paste-url" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="https://youtu.be/…" value={url} onChange={(e) => change(e.target.value)} />
          <Button variant="outline" onClick={() => void paste()}>
            <ClipboardPaste className="size-4" aria-hidden />
            Paste
          </Button>
        </div>
        <DrawerDescription id="paste-help" className="text-sm text-fg-muted">
          Copy a karaoke or videoke link from YouTube. Tip: Playlist and Mix links are automatically reduced to one song.
        </DrawerDescription>
        <a href={FIND_ON_YOUTUBE} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1 font-semibold text-fg underline underline-offset-4">
          Find on YouTube
          <ExternalLink className="size-4" aria-hidden />
          <span className="sr-only">(opens in a new tab)</span>
        </a>
      </div>

      <div aria-live="polite" className="mt-2 grid gap-3">
        {check.phase === "checking" ? <p className="text-fg-muted">Checking link…</p> : null}
        {check.phase === "error" ? <p className="text-bad">{check.message}</p> : null}
        {ready ? (
          <>
            <div className="flex gap-3 rounded-md bg-elevated p-3">
              {/* eslint-disable-next-line @next/next/no-img-element -- ytimg thumbnail */}
              <img src={ready.data.thumbnailUrl} alt="" width={160} height={90} className="aspect-video w-28 shrink-0 rounded-md bg-bg object-cover" />
              <div className="min-w-0">
                <p className="line-clamp-2 wrap-anywhere font-semibold">{songTitle({ title: ready.data.title ?? null })}</p>
                {ready.data.channel ? <p className="truncate text-sm text-fg-muted">{ready.data.channel}</p> : null}
              </div>
            </div>
            {blocked ? <p className="text-bad">{blocked}</p> : null}
            {STATUS_NOTE[ready.data.status] ? <p className="text-warn">{STATUS_NOTE[ready.data.status]}</p> : null}
            {ready.existing ? <p className="text-warn">{ready.existing.performerName} already has this song in the queue.</p> : null}
            <Button variant="outline" className="justify-self-start" onClick={() => { change(""); field.current?.focus(); }}>
              Use a different link
            </Button>
          </>
        ) : null}
      </div>

      {ready && !blocked ? (
        <div className="mt-2 grid gap-3">
          {isHost && !replace ? (
            <div className="grid gap-1">
              <Label htmlFor="paste-who">Who’s singing?</Label>
              <select id="paste-who" value={who} onChange={(e) => setWho(e.target.value)} className="min-h-11 w-full rounded-md border-[1.5px] border-line-strong bg-surface px-3 text-fg">
                <option value="">{me.name} (you)</option>
                {singers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
                <option value={NEW_PERSON}>+ Someone without a phone</option>
              </select>
              {who === NEW_PERSON ? (
                <>
                  <Label htmlFor="paste-name" className="mt-1">Their name</Label>
                  <Input id="paste-name" maxLength={100} autoComplete="off" value={newName} onChange={(e) => setNewName(e.target.value)} />
                </>
              ) : null}
            </div>
          ) : null}
          {!replace && !ready.data.inCatalog ? (
            <div className="grid gap-2">
              <label className="flex min-h-11 items-center gap-3">
                <input type="checkbox" checked={contribute} onChange={(e) => setContribute(e.target.checked)} className="size-5 shrink-0 accent-primary" />
                <span>Add this to the shared songbook</span>
              </label>
              {contribute ? (
                <>
                  <Button variant="ghost" className="justify-self-start" aria-expanded={details} onClick={() => setDetails(!details)}>
                    Add details {details ? "▾" : "▸"}
                  </Button>
                  {details
                    ? (["title", "artist", "version"] as const).map((k) => (
                        <div key={k} className="grid gap-1">
                          <Label htmlFor={`note-${k}`}>{k === "title" ? "Song title (optional)" : k === "artist" ? "Artist (optional)" : "Version, e.g. female key (optional)"}</Label>
                          <Input id={`note-${k}`} maxLength={100} value={note[k]} onChange={(e) => setNote({ ...note, [k]: e.target.value })} />
                        </div>
                      ))
                    : null}
                </>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {error ? <p role="alert" className="mt-2 text-bad">{error}</p> : null}
      <Button size="lg" className="mt-4 w-full" disabled={!ready || Boolean(blocked) || busy || needsName} onClick={() => void submit()}>
        {busy ? "Working…" : label}
      </Button>
    </>
  );
}
