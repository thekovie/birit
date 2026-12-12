export type Role = "HOST" | "GUEST" | "STAGE";

export interface Actor {
  participantId: string;
  roomId: string;
  role: Role;
  displayName: string;
}
