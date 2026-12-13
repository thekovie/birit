import { readBuildId, swSource } from "@/server/service-worker";

// A GET handler is otherwise prerendered at build time, before .next/BUILD_ID exists.
export const dynamic = "force-dynamic";

let body: string | null = null;

export function GET() {
  // Dev would read a stale BUILD_ID from the last `pnpm build`; a 404 also unregisters a leftover worker.
  if (process.env.NODE_ENV !== "production") return new Response("Not found", { status: 404 });
  if (body === null) {
    const id = readBuildId();
    if (!id) return new Response("Not found", { status: 404 });
    body = swSource(id);
  }
  return new Response(body, { headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-cache" } });
}
