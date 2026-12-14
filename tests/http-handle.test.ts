import { afterEach, describe, expect, it, vi } from "vitest";
import { handle } from "@/server/http";
import { AppError } from "@/server/errors";

vi.stubEnv("NODE_ENV", "production");
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/server/db/client", () => ({ getDb: () => ({}) }));

const lines = () => stdout.mock.calls.map(([line]) => JSON.parse(String(line)) as Record<string, unknown>);
const stdout = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
const req = (method: string, path: string) => new Request(`http://localhost:3000${path}?code=SECRET`, { method, headers: { cookie: "birit_r_x=tok" }, body: method === "GET" ? undefined : "{\"code\":\"SECRET\"}" });
const okRun = async () => new Response("{}", { status: 201 });

afterEach(() => {
  stdout.mockClear();
  delete (globalThis as Record<string, unknown>).__birit_shutdown;
});

describe("handle request log", () => {
  it("logs one line for a mutation with method, path, status, ms and roomId, and nothing sensitive", async () => {
    await handle(req("POST", "/api/rooms/abc123/reservations"), okRun);
    const [line] = lines();
    expect(line).toMatchObject({ message: "request", method: "POST", path: "/api/rooms/abc123/reservations", status: 201, roomId: "abc123" });
    expect(typeof line.ms).toBe("number");
    expect(JSON.stringify(line)).not.toMatch(/SECRET|tok/);
  });
  it("logs no line for GET or the noisy stage routes", async () => {
    await handle(req("GET", "/api/rooms/abc123"), okRun);
    for (const name of ["heartbeat", "position", "ack"]) await handle(req("POST", `/api/rooms/abc123/stage/${name}`), okRun);
    expect(lines()).toEqual([]);
  });
  it("logs the status of a failed request and leaves roomId off room-less paths", async () => {
    await handle(req("POST", "/api/rooms"), async () => {
      throw new AppError(409, "X", "no");
    });
    expect(lines()[0]).toMatchObject({ status: 409, path: "/api/rooms" });
    expect(lines()[0]).not.toHaveProperty("roomId");
  });
});

describe("handle while draining", () => {
  it("answers 503 with Retry-After and never runs the route", async () => {
    const { startDraining } = await import("@/server/shutdown");
    startDraining();
    const run = vi.fn(okRun);
    const response = await handle(req("GET", "/api/rooms/abc123/events"), run);
    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("2");
    expect((await response.json()).error.code).toBe("DRAINING");
    expect(run).not.toHaveBeenCalled();
  });
});

describe("handle counts requests in flight", () => {
  it("counts a request while it runs and releases it after success or failure, so shutdown can wait for it", async () => {
    const { inFlight } = await import("@/server/shutdown");
    let release!: () => void;
    const held = handle(req("POST", "/api/rooms/abc/x"), () => new Promise<Response>((done) => (release = () => done(new Response("{}")))));
    expect(inFlight()).toBe(1);
    release();
    await held;
    expect(inFlight()).toBe(0);
    await handle(req("POST", "/api/rooms/abc/x"), async () => {
      throw new AppError(409, "X", "x");
    });
    expect(inFlight()).toBe(0);
  });
});
