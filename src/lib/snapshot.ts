import type { Role } from "@/lib/permissions";
import type { RoomSettings } from "@/lib/settings";

export interface SnapshotPerson {
  id: string;
  name: string;
  role: Role;
  approval: "PENDING" | "APPROVED";
  connected: boolean;
  /** False for a singer the host added who has no phone: they are never "away". */
  hasPhone: boolean;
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
}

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
}
