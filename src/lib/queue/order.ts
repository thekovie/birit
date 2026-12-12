import type { ReservationStatus } from "@/server/db/schema";

export type QueueMode = "fair" | "fifo";

export interface QueueRow {
  id: string;
  performerId: string;
  status: ReservationStatus;
  round: number;
  manualRank: number | null;
  pinnedNext: boolean;
  createdSeq: number;
}

/**
 * The pending songs in the order they will be sung: the pinned one, then host-ranked ones, then by round (fair mode
 * only), then arrival. NEEDS_REPLACEMENT rows wait outside the order until replaced. Both modes read the same stored
 * keys, so switching modes never loses anything.
 */
export function orderQueue<T extends QueueRow>(rows: readonly T[], mode: QueueMode): T[] {
  const rank = (r: T) => r.manualRank ?? Number.POSITIVE_INFINITY;
  return rows
    .filter((r) => r.status === "PENDING")
    .sort((a, b) => Number(b.pinnedNext) - Number(a.pinnedNext) || rank(a) - rank(b) || (mode === "fair" ? a.round - b.round : 0) || a.createdSeq - b.createdSeq);
}

const NOT_TURNS: readonly ReservationStatus[] = ["FAILED", "CANCELLED"];
const SPENT: readonly ReservationStatus[] = ["CALLED", "PLAYING", "COMPLETED", "SKIPPED"];

/** A late arrival joins the end of the round being sung, never an earlier one: the highest round already started or done. */
export function roundFloor(rows: readonly Pick<QueueRow, "status" | "round">[]): number {
  return rows.reduce((max, r) => (SPENT.includes(r.status) ? Math.max(max, r.round) : max), 0);
}

/**
 * Round for a performer's new song: one past their highest live round (a waiting-for-new-video song keeps its round),
 * so a defer or a late start never puts two of their songs in the same round. FAILED and CANCELLED don't count.
 */
export function computeRound(performerRows: readonly Pick<QueueRow, "status" | "round">[], floor: number): number {
  const live = performerRows.filter((r) => !NOT_TURNS.includes(r.status));
  return Math.max(floor, ...live.map((r) => r.round + 1));
}
