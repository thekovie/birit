export type Role = "HOST" | "GUEST" | "STAGE";

export interface Actor {
  participantId: string;
  roomId: string;
  role: Role;
  displayName: string;
}

export type Approval = "PENDING" | "APPROVED" | "REJECTED";

/** Who may use the songbook, queue and reservations at all: approved people, never the stage screen. */
export const canUseQueue = (actor: Pick<Actor, "role">, approval: Approval) => approval === "APPROVED" && actor.role !== "STAGE";

/** The host reserves for anyone; a guest only for themselves. */
export const canReserveFor = (actor: Pick<Actor, "role" | "participantId">, performerId: string) => actor.role === "HOST" || (actor.role === "GUEST" && actor.participantId === performerId);

/** The host changes any song; a guest only songs they asked for or sing. */
export const canModifyReservation = (actor: Pick<Actor, "role" | "participantId">, reservation: { requesterId: string; performerId: string }) =>
  actor.role === "HOST" || (actor.role === "GUEST" && (reservation.requesterId === actor.participantId || reservation.performerId === actor.participantId));
