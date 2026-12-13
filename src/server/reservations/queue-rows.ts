import { eq } from "drizzle-orm";
import type { QueueRow } from "@/lib/queue/order";
import type { Tx } from "@/server/db/client";
import { reservations } from "@/server/db/schema";

export const loadQueueRows = (tx: Tx, roomId: string): Promise<(QueueRow & { requesterId: string })[]> =>
  tx
    .select({ id: reservations.id, performerId: reservations.performerId, requesterId: reservations.requesterId, status: reservations.status, round: reservations.round, manualRank: reservations.manualRank, pinnedNext: reservations.pinnedNext, createdSeq: reservations.createdSeq })
    .from(reservations)
    .where(eq(reservations.roomId, roomId));
