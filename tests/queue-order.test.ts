import { describe, expect, it } from "vitest";
import { computeRound, orderQueue, roundFloor, type QueueRow } from "@/lib/queue/order";

let seq = 0;
const row = (id: string, performerId: string, round: number, extra: Partial<QueueRow> = {}): QueueRow => ({ id, performerId, status: "PENDING", round, manualRank: null, pinnedNext: false, createdSeq: ++seq, ...extra });
const ids = (rows: QueueRow[], mode: "fair" | "fifo" = "fair") => orderQueue(rows, mode).map((r) => r.id).join("");

describe("orderQueue", () => {
  it("fair rotation matches the brief's example (A D F G B E C)", () => {
    seq = 0;
    // Miguel A B C, Kovie D E, Rafa F, JD G, reserved in the order of the brief's listing
    const rows = [row("A", "m", 0), row("B", "m", 1), row("C", "m", 2), row("D", "k", 0), row("E", "k", 1), row("F", "r", 0), row("G", "j", 0)];
    expect(ids(rows)).toBe("ADFGBEC");
    expect(ids(rows, "fifo")).toBe("ABCDEFG");
  });

  it("puts a late arrival at the end of the round being sung, ahead of later rounds", () => {
    seq = 0;
    const rows = [row("A", "m", 0, { status: "PLAYING" }), row("B", "m", 1), row("D", "k", 0), row("E", "k", 1)];
    const lateRound = computeRound([], roundFloor(rows));
    expect(lateRound).toBe(0);
    const late = row("L", "n", lateRound);
    expect(ids([...rows, late])).toBe("DLBE");
  });

  it("floors a late arrival's round to the highest round started or finished", () => {
    expect(roundFloor([{ status: "COMPLETED", round: 2 }, { status: "PLAYING", round: 1 }, { status: "PENDING", round: 5 }])).toBe(2);
    expect(roundFloor([{ status: "PENDING", round: 5 }])).toBe(0);
    expect(computeRound([{ status: "COMPLETED", round: 0 }, { status: "PENDING", round: 1 }, { status: "CANCELLED", round: 7 }, { status: "FAILED", round: 7 }], 0)).toBe(2);
    expect(computeRound([], 3)).toBe(3);
  });

  it("never gives a singer two songs in one round after a defer", () => {
    seq = 0;
    const m1 = row("M1", "m", 1);
    const k1 = row("K1", "k", 0);
    const m2 = row("M2", "m", computeRound([m1], 0));
    const k2 = row("K2", "k", computeRound([k1], 0));
    expect(ids([m1, k1, m2, k2])).toBe("K1M1K2M2");
  });

  it("gives a late arrival's second song the next round, not the same one", () => {
    seq = 0;
    const rows = [row("A", "a", 1, { status: "PLAYING" }), row("B", "b", 1)];
    const l1 = row("L1", "l", computeRound([], roundFloor(rows)));
    const l2 = row("L2", "l", computeRound([l1], roundFloor(rows)));
    expect([l1.round, l2.round]).toEqual([1, 2]);
  });

  it("counts a song waiting for a new video when placing the singer's next song", () => {
    expect(computeRound([{ status: "NEEDS_REPLACEMENT", round: 0 }], 0)).toBe(1);
  });

  it("freezes manual ranks ahead of newer songs and honours the pin first", () => {
    seq = 0;
    const rows = [row("A", "m", 0, { manualRank: 2 }), row("B", "k", 0, { manualRank: 1 }), row("C", "r", 0), row("D", "j", 0, { pinnedNext: true })];
    expect(ids(rows)).toBe("DBAC");
    expect(ids(rows, "fifo")).toBe("DBAC");
  });

  it("leaves songs needing a new video out of the order", () => {
    seq = 0;
    const rows = [row("A", "m", 0, { status: "NEEDS_REPLACEMENT" }), row("B", "k", 0), row("C", "r", 0, { status: "CANCELLED" }), row("D", "j", 0, { status: "COMPLETED" })];
    expect(ids(rows)).toBe("B");
  });

  it("keeps stored rounds when the mode changes, so switching back restores the rotation", () => {
    seq = 0;
    const rows = [row("A", "m", 0), row("B", "m", 1), row("C", "k", 0)];
    expect(ids(rows, "fifo")).toBe("ABC");
    expect(ids(rows, "fair")).toBe("ACB");
  });
});
