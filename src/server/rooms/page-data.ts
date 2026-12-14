import "server-only";
import { cookies } from "next/headers";
import { removalReason, resolveActor } from "@/server/auth/actor";
import { credentialCookieName } from "@/server/auth/credentials";
import { getDb } from "@/server/db/client";
import { getSnapshot } from "./snapshot";

/**
 * For the room page: the visitor's snapshot, or why they can't see it. A guest the host turned away hears that;
 * everyone else outside the room (no cookie, removed, expired) gets the same answer.
 */
export async function loadRoomForPage(roomId: string) {
  const token = (await cookies()).get(credentialCookieName(roomId))?.value;
  const actor = await resolveActor(getDb(), roomId, token);
  if (actor) return { snapshot: await getSnapshot(getDb(), actor), left: null };
  const reason = await removalReason(getDb(), roomId, token);
  return { snapshot: null, left: reason === "rejected" ? ("rejected" as const) : ("removed" as const) };
}
