import type { Role } from "@/lib/permissions";
import type { RoomSettings } from "@/lib/settings";

export interface SnapshotPerson {
  id: string;
  name: string;
  role: Role;
  approval: "PENDING" | "APPROVED";
  connected: boolean;
}

/** What a phone needs to draw the room. A guest still waiting for approval gets `participants: []` and no more. */
export interface RoomSnapshot {
  room: { id: string; name: string; code: string; status: "OPEN" | "LOCKED" | "CLOSED"; revision: number; settings: RoomSettings };
  me: { participantId: string; role: Role; name: string; approval: "PENDING" | "APPROVED" };
  participants: SnapshotPerson[];
  /** People connected right now (the host and approved guests). */
  presence: number;
}
