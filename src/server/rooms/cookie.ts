import { cookies } from "next/headers";
import { getEnv } from "@/env";
import { credentialCookieName, credentialCookieOptions } from "@/server/auth/credentials";

export async function setRoomCookie(roomId: string, token: string): Promise<void> {
  (await cookies()).set(credentialCookieName(roomId), token, credentialCookieOptions(getEnv().APP_URL));
}
