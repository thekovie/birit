"use client";

import { ChevronRight, ExternalLink, Link2, Loader2, Plus, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { PasteLinkSheet } from "@/components/room/paste-link-sheet";
import { songTitle, Thumb } from "@/components/room/reservation-row";
import { useReserve, type ReserveBody } from "@/components/room/use-reserve";
import { DuplicateSheet, VersionSheet } from "@/components/room/version-sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import type { Mutate } from "@/hooks/use-room";
import { api } from "@/lib/api-client";
import { CATEGORIES } from "@/lib/categories";
import type { RoomSnapshot } from "@/lib/snapshot";
import { cn } from "@/lib/utils";
import type { ReservedTonight, SongbookSong } from "@/server/reservations/songbook";

const SEARCH_DEBOUNCE_MS = 250;

interface Songbook {
  songs: SongbookSong[];
  reservedTonight: ReservedTonight[];
}

export function SongbookTab({ snapshot, mutate }: { snapshot: RoomSnapshot; mutate: Mutate }) {
  const toast = useToast();
  const { reserve, busy } = useReserve(mutate);
  const roomId = snapshot.room.id;
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  const [category, setCategory] = useState("");
  const [result, setResult] = useState<{ key: string; data: Songbook } | null>(null);
  const [catalogEmpty, setCatalogEmpty] = useState(false);
  const [pasting, setPasting] = useState(false);
  const [picking, setPicking] = useState<SongbookSong | null>(null);
  const [duplicate, setDuplicate] = useState<{ body: ReserveBody; label: string; who: string } | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(q.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [q]);

  // Coming back to the app re-asks: the catalog can change while the same search sits in the box (a restore, an approve).
  const [returned, setReturned] = useState(0);
  useEffect(() => {
    const back = () => {
      if (document.visibilityState === "visible") setReturned((n) => n + 1);
    };
    document.addEventListener("visibilitychange", back);
    window.addEventListener("focus", back);
    return () => {
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("focus", back);
    };
  }, []);

  const key = `${debounced}|${category}`;
  // Refetch when a song is added so "Reserved tonight" stays current while the tab is open.
  const queueIds = snapshot.queue.map((r) => r.id).join();
  useEffect(() => {
    let alive = true;
    api<Songbook>(`/api/rooms/${roomId}/songbook?${new URLSearchParams({ q: debounced, category })}`)
      .then((data) => {
        if (!alive) return;
        setResult({ key, data });
        if (!debounced && !category) setCatalogEmpty(data.songs.length === 0);
      })
      .catch((error) => {
        if (!alive) return;
        toast.fail(error);
        setResult({ key, data: { songs: [], reservedTonight: [] } });
      });
    return () => {
      alive = false;
    };
  }, [roomId, debounced, category, key, toast, queueIds, returned]);

  const loading = result?.key !== key || q.trim() !== debounced;
  const data = result?.data;
  const searching = q.trim() !== "" || category !== "";

  async function quick(body: ReserveBody, label: string, who = "Someone") {
    const outcome = await reserve(body, label);
    if (outcome.status === "duplicate") setDuplicate({ body, label, who: outcome.existing?.performerName ?? who });
    else if (outcome.status === "error" && outcome.error) toast.fail(outcome.error);
  }
  const onePick = (song: SongbookSong) => {
    const version = song.versions.find((v) => v.isDefault);
    if (version) void quick({ versionId: version.id }, song.title);
    else setPicking(song);
  };

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <h2 className="text-2xl">Songbook</h2>
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-ink-soft" aria-hidden />
        <Input type="search" aria-label="Search song or artist" placeholder="Search song or artist…" autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)} className="pl-10" />
        {loading ? <Loader2 className="absolute top-1/2 right-3 size-5 -translate-y-1/2 animate-spin text-ink-soft" role="status" aria-label="Searching" /> : null}
      </div>
      <button type="button" onClick={() => setPasting(true)} className="flex min-h-12 w-full cursor-pointer items-center gap-3 rounded-lg border border-rule bg-panel px-4 text-left font-semibold hover:bg-raise">
        <Link2 className="size-5 shrink-0 text-magenta-ink" aria-hidden />
        <span className="flex-1">Paste a YouTube link</span>
        <ChevronRight className="size-5 text-ink-soft" aria-hidden />
      </button>

      {result && !catalogEmpty ? (
        <div role="group" aria-label="Categories" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
          {CATEGORIES.map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={category === c}
              onClick={() => setCategory(category === c ? "" : c)}
              className={cn("min-h-11 shrink-0 cursor-pointer rounded-full border px-4 font-semibold", category === c ? "border-magenta bg-magenta text-on-magenta" : "border-input bg-panel hover:bg-raise")}
            >
              {c}
            </button>
          ))}
        </div>
      ) : null}

      {data && !q.trim() && !category && data.reservedTonight.length ? (
        <section aria-labelledby="tonight-title">
          <h3 id="tonight-title" className="text-sm tracking-wide text-jeepney">RESERVED TONIGHT</h3>
          <ul className="mt-2 grid grid-cols-[minmax(0,1fr)] gap-2">
            {data.reservedTonight.map((r) => (
              <li key={r.videoId} className="flex items-center gap-3 rounded-lg bg-panel py-2 pr-2 pl-3">
                <Thumb src={r.thumbnailUrl} />
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 wrap-anywhere font-semibold">{songTitle(r)}</span>
                  {r.channel ? <span className="block truncate text-sm text-ink-soft">{r.channel}</span> : null}
                </span>
                <Button size="icon" variant="outline" disabled={busy} aria-label={`Reserve ${songTitle(r)}`} onClick={() => void quick({ videoId: r.videoId }, r.title ?? "Song")}>
                  <Plus className="size-5" aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {data && data.songs.length ? (
        <section aria-labelledby="results-title">
          <h3 id="results-title" className="text-sm tracking-wide text-jeepney">{q.trim() ? "RESULTS" : category ? category.toUpperCase() : "POPULAR PICKS"}</h3>
          <ul className="mt-2 grid grid-cols-[minmax(0,1fr)] gap-2">
            {data.songs.map((s) => (
              <li key={s.id} className="flex items-center gap-2 rounded-lg bg-panel py-2 pr-2 pl-3">
                <button type="button" onClick={() => setPicking(s)} className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-left" aria-label={`${s.title}, ${s.artist}. Pick a version`}>
                  <Thumb src={s.versions[0].thumbnailUrl} />
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 wrap-anywhere font-semibold">{s.title}</span>
                    <span className="block text-sm wrap-anywhere text-ink-soft">
                      {s.artist} <span className="whitespace-nowrap">· {s.versions.length} {s.versions.length === 1 ? "version" : "versions"}</span>
                    </span>
                  </span>
                </button>
                <Button size="icon" variant="outline" disabled={busy} aria-label={`Reserve ${s.title}`} onClick={() => onePick(s)}>
                  <Plus className="size-5" aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {data && !data.songs.length && searching && !loading ? (
        <div className="rounded-lg border border-dashed border-rule px-4 py-6 text-center">
          <p className="text-xl font-bold font-display">No songs found</p>
          <p className="mt-1 text-ink-soft">Find a karaoke video on YouTube, then paste its link here.</p>
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            <a
              href={`https://www.youtube.com/results?${new URLSearchParams({ search_query: `${q.trim() || category} karaoke` })}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-11 items-center gap-2 rounded-full border-[1.5px] border-input px-5 font-semibold"
            >
              Find on YouTube
              <ExternalLink className="size-4" aria-hidden />
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
            <Button onClick={() => setPasting(true)}>Paste a link</Button>
          </div>
        </div>
      ) : null}
      {data && catalogEmpty && !searching ? <p className="rounded-lg border border-dashed border-rule px-4 py-6 text-center text-ink-soft">The songbook fills up soon — paste a YouTube link for now</p> : null}

      <PasteLinkSheet open={pasting} onOpenChange={setPasting} roomId={roomId} me={snapshot.me} people={snapshot.participants} mutate={mutate} />
      <VersionSheet
        song={picking}
        busy={busy}
        onClose={() => setPicking(null)}
        onReserve={(versionId) => {
          const song = picking;
          setPicking(null);
          if (song) void quick({ versionId }, song.title);
        }}
      />
      <DuplicateSheet
        who={duplicate?.who ?? null}
        busy={busy}
        onClose={() => setDuplicate(null)}
        onConfirm={() => {
          const d = duplicate;
          setDuplicate(null);
          if (d) void quick({ ...d.body, allowDuplicate: true }, d.label);
        }}
      />
    </div>
  );
}
