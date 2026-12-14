import { describe, expect, it } from "vitest";
import { availabilityOf, resumeSeconds } from "@/lib/playback";

const pb = { state: "PLAYING" as const, positionS: 60, positionAt: 1_000_000, durationS: 200 };

describe("resumeSeconds", () => {
  it("extrapolates a playing song from when its position was saved, minus the 3 s back-off", () => {
    expect(resumeSeconds(pb, 1_030_000)).toBe(87);
  });
  it("does not advance a paused song", () => {
    expect(resumeSeconds({ ...pb, state: "PAUSED" }, 1_300_000)).toBe(57);
  });
  it("never seeks past the end after a long gap", () => {
    expect(resumeSeconds(pb, 9_000_000)).toBe(192);
  });
  it("stays at the saved position when the duration is unknown, and never below zero", () => {
    expect(resumeSeconds({ ...pb, durationS: null }, 9_000_000)).toBe(57);
    expect(resumeSeconds({ ...pb, positionS: 1 }, 1_000_000)).toBe(0);
  });
  it("ignores a server clock that is behind the saved time", () => {
    expect(resumeSeconds(pb, 900_000)).toBe(57);
  });
});

it("maps each failure code to an availability", () => {
  expect(([2, 100, 101, 150, 5, "timeout", 153] as const).map((c) => availabilityOf(c))).toEqual(["UNAVAILABLE", "UNAVAILABLE", "RESTRICTED", "RESTRICTED", "TEMPORARY_ERROR", "TEMPORARY_ERROR", "CONFIG"]);
});
