import { and, eq, isNull, sql } from "drizzle-orm";
import type { CommandKind, PlaybackSnapshot, StageState } from "@/lib/playback";
import type { Db } from "@/server/db/client";
import { participants, playback } from "@/server/db/schema";

/** The playback row as screens see it, with the stage's link state worked out. A room that never played is simply idle. */
export async function readPlayback(db: Db, roomId: string): Promise<{ playback: PlaybackSnapshot; stageState: StageState | null }> {
  const [row] = await db
    .select({ pb: playback, leaseLive: sql<boolean>`COALESCE(${playback.leaseExpiresAt} > now(), false)` })
    .from(playback)
    .where(eq(playback.roomId, roomId));
  const [stage] = await db.select({ id: participants.id }).from(participants).where(and(eq(participants.roomId, roomId), eq(participants.role, "STAGE"), isNull(participants.removedAt))).limit(1);
  const pb = row?.pb;
  const link = !stage ? "none" : !pb?.stageParticipantId ? "paired" : row.leaseLive ? "connected" : "disconnected";
  return {
    stageState: pb?.stageState ?? null,
    playback: {
      state: pb?.state ?? "IDLE",
      reservationId: pb?.reservationId ?? null,
      runNo: pb?.runNo ?? 0,
      positionS: pb?.positionS ?? 0,
      positionAt: (pb?.positionAt ?? new Date()).getTime(),
      durationS: pb?.durationS ?? null,
      commandId: pb?.commandId ?? null,
      commandAt: pb?.commandAt?.getTime() ?? null,
      ackedCommandId: pb?.ackedCommandId ?? null,
      breakPending: pb?.breakPending ?? false,
      stage: link,
      buffering: pb?.buffering ?? false,
      commandKind: (pb?.commandKind as CommandKind | null | undefined) ?? null,
      volume: pb?.volume ?? 100,
      muted: pb?.muted ?? false,
    },
  };
}
