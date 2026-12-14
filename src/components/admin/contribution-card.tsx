"use client";

import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Confirm } from "@/components/ui/confirm";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Thumb } from "@/components/room/reservation-row";
import type { PendingItem } from "@/server/admin/lists";
import { useAdminAction } from "./use-admin-action";
import { WatchLink } from "./watch-link";

export function ContributionCard({ item }: { item: PendingItem }) {
  const id = useId();
  const { run, busy, error } = useAdminAction();
  const [title, setTitle] = useState(item.suggestedTitle ?? "");
  const [artist, setArtist] = useState(item.suggestedArtist ?? "");
  const [label, setLabel] = useState(item.suggestedVersion ?? "");
  const [makeDefault, setMakeDefault] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const base = `/api/admin/contributions/${item.id}`;

  return (
    <li className="grid gap-3 rounded-md bg-surface px-4 py-4">
      <div className="flex items-start gap-3">
        <Thumb src={item.thumbnailUrl} />
        <div className="min-w-0 flex-1">
          <p className="font-semibold break-words">
            {item.title ?? (
              <>
                Title unavailable <span className="whitespace-nowrap">· {item.videoId}</span>
              </>
            )}
          </p>
          <p className="text-sm break-words text-fg-muted">
            {item.channel ? `${item.channel} ` : ""}
            <span className="whitespace-nowrap">
              {item.channel ? "· " : ""}suggested {item.createdAt}
            </span>
          </p>
        </div>
      </div>
      {item.suggestedTitle || item.suggestedArtist || item.suggestedVersion ? (
        <p className="text-sm break-words text-fg-muted">
          Suggested: {item.suggestedTitle ?? "—"} / {item.suggestedArtist ?? "—"} / {item.suggestedVersion ?? "—"}
        </p>
      ) : null}
      <WatchLink videoId={item.videoId} />
      <form
        className="grid gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void run(`${base}/approve`, { title, artist, label, makeDefault }, "Approved");
        }}
      >
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-title`}>Title</Label>
          <Input id={`${id}-title`} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} aria-invalid={error && !title.trim() ? true : undefined} aria-describedby={error ? `${id}-error` : undefined} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-artist`}>Artist</Label>
          <Input id={`${id}-artist`} value={artist} onChange={(e) => setArtist(e.target.value)} maxLength={200} aria-invalid={error && !artist.trim() ? true : undefined} aria-describedby={error ? `${id}-error` : undefined} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-label`}>Version label</Label>
          <Input id={`${id}-label`} value={label} onChange={(e) => setLabel(e.target.value)} maxLength={100} placeholder="Karaoke" />
        </div>
        <label className="flex min-h-11 items-center gap-3">
          <input type="checkbox" checked={makeDefault} onChange={(e) => setMakeDefault(e.target.checked)} className="size-6 shrink-0 accent-primary" />
          Make default version
        </label>
        {error ? (
          <p id={`${id}-error`} role="alert" className="text-bad">
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={busy}>
            Approve
          </Button>
          <Button variant="outline" disabled={busy || rejecting} onClick={() => setRejecting(true)}>
            Reject
          </Button>
        </div>
      </form>
      {rejecting ? (
        <Confirm
          label="Reject this suggestion?"
          body="Nobody can suggest this video again."
          action="Reject"
          busy={busy}
          onKeep={() => setRejecting(false)}
          onConfirm={() => void run(`${base}/reject`, {}, "Rejected")}
        />
      ) : null}
    </li>
  );
}
