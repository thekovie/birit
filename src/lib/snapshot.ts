import type { Role } from "@/lib/permissions";
import type { FailureCode, PlaybackSnapshot, StageState } from "@/lib/playback";
import type { RoomSettings } from "@/lib/settings";
import type { SongbookVersion } from "@/server/reservations/songbook";

export interface SnapshotPerson {
  id: string;
  name: string;
  role: Role;
  approval: "PENDING" | "APPROVED";
  connected: boolean;
  /** False for a singer the host added who has no phone: they are never "away". */
  hasPhone: boolean;
  /** Host only: songs this person has waiting, being sung or needing a new video. */
  activeSongs?: number;
}

/** A song in the queue. `position` counts waiting songs only (1 = next); null for the one being sung or needing a new video. */
export interface SnapshotReservation {
  id: string;
  videoId: string;
  /** Null when YouTube details weren't available; show "YouTube video (details unavailable)". */
  title: string | null;
  channel: string | null;
  thumbnailUrl: string;
  status: "PENDING" | "CALLED" | "PLAYING" | "NEEDS_REPLACEMENT";
  performerId: string;
  performerName: string;
  requesterId: string;
  /** The signed-in person is the performer. */
  isMine: boolean;
  position: number | null;
  pinnedNext: boolean;
  manualRank: number | null;
  /** Host only, on a song needing a new video: YouTube's code and a plain reason. */
  failure?: { code: FailureCode; reason: string } | null;
  /** The performer only (not the host, who has `failure`): why their video couldn't play. */
  failureReason?: string | null;
  /** Host and performer only, on a song needing a new video: other published versions of the same song. */
  altVersions?: SnapshotAltVersion[];
}
export type SnapshotAltVersion = SongbookVersion;

/** What a phone needs to draw the room. A guest still waiting for approval gets `participants: []` and no more. */
export interface RoomSnapshot {
  room: { id: string; name: string; code: string; status: "OPEN" | "LOCKED" | "CLOSED"; revision: number; settings: RoomSettings };
  me: { participantId: string; role: Role; name: string; approval: "PENDING" | "APPROVED" };
  participants: SnapshotPerson[];
  /** People connected right now (the host and approved guests). */
  presence: number;
  /** Being sung (CALLED/PLAYING), then waiting in sung order, then needing a new video. Empty for a guest not yet approved. */
  queue: SnapshotReservation[];
  /** `queue` filtered to the signed-in person as performer. */
  mine: SnapshotReservation[];
  /** The server's clock (epoch ms) when this was built: phones compare times in `playback` against it, not against their own clock. */
  serverNow: number;
  /** Null for a guest not yet approved. */
  playback: PlaybackSnapshot | null;
  /** Host only: what the stage screen last reported (a tap needed, a configuration or player problem). */
  stageState?: StageState | null;
}

/** All the stage screen is told: no names beyond the singers, no people list, nothing about who else is here. */
export interface StageSnapshot {
  room: { id: string; name: string; code: string; status: "OPEN" | "LOCKED" | "CLOSED"; revision: number };
  /** Approved people connected right now (the stage itself excluded). */
  connected: number;
  countdownS: number;
  serverNow: number;
  playback: PlaybackSnapshot;
  current: { videoId: string; title: string | null; performerName: string } | null;
  /** The singer after the current one (the announced next when one is pinned). */
  next: { performerName: string; title: string | null } | null;
  /** Songs waiting. */
  queueCount: number;
}
