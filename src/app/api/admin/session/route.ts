import { z } from "zod";
import { configuredToken, signIn, signOut } from "@/server/admin/session";
import { clientIp } from "@/server/auth/client-ip";
import { getDb } from "@/server/db/client";
import { handle, ok, readJson } from "@/server/http";

const body = z.object({ token: z.string().max(200) });

export async function POST(request: Request) {
  return handle(request, async () => {
    configuredToken(); // admin off must 404 before the body is parsed, or the route's existence leaks
    const { token } = await readJson(request, body);
    await signIn(getDb(), token, clientIp(request.headers));
    return ok({ signedIn: true });
  });
}

export async function DELETE(request: Request) {
  return handle(request, async () => {
    await signOut(getDb());
    return ok({ signedIn: false });
  });
}
