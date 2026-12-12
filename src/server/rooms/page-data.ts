import "server-only";
import { cookies } from "next/headers";
import { resolveActor } from "@/server/auth/actor";
import { credentialCookieName } from "@/server/auth/credentials";
import { getDb } from "@/server/db/client";
import { getSnapshot } from "./snapshot";

/** For the room page: the visitor's snapshot, or null when they are not part of the room. */
export async function loadRoomForPage(roomId: string) {
  const token = (await cookies()).get(credentialCookieName(roomId))?.value;
  const actor = await resolveActor(getDb(), roomId, token);
  return actor ? getSnapshot(getDb(), actor) : null;
}
