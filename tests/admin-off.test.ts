import { describe, expect, it, vi } from "vitest";
import { DELETE as signOutRoute, POST as signInRoute } from "@/app/api/admin/session/route";
import { POST as rejectRoute } from "@/app/api/admin/contributions/[id]/reject/route";
import { Browser } from "./helpers/http";

vi.mock("next/headers", () => import("./helpers/headers-mock"));
vi.mock("@/env", async (original) => {
  const real = await original<typeof import("@/env")>();
  return { ...real, getEnv: () => ({ ...real.getEnv(), ADMIN_TOKEN: undefined }) };
});

describe("admin without ADMIN_TOKEN", () => {
  it("does not exist: every route is 404", async () => {
    const b = new Browser();
    expect((await b.call(signInRoute, { body: { token: "anything-at-all-anything-at-all-123" } })).status).toBe(404);
    expect((await b.call(signOutRoute, { method: "DELETE" })).status).toBe(404);
    expect((await b.call(rejectRoute, { params: { id: "00000000-0000-4000-8000-000000000000" } })).status).toBe(404);
  });
});
