import { describe, expect, it } from "vitest";
import { parseName } from "@/lib/name";

const name = (input: string) => {
  const r = parseName(input);
  return r.ok ? r.name : null;
};

describe("parseName", () => {
  it("keeps Filipino letters and emoji", () => {
    expect(name("Peña")).toBe("Peña");
    expect(name("Ate Joy 🎤")).toBe("Ate Joy 🎤");
    expect(name("👨‍👩‍👧")).toBe("👨‍👩‍👧");
  });

  it("trims and collapses whitespace", () => {
    expect(name("  Kuya   Ben \t")).toBe("Kuya Ben");
  });

  it("normalizes to NFKC (full-width and combining forms)", () => {
    expect(name("Ｊoy")).toBe("Joy");
    expect(name("Peña")).toBe("Peña");
  });

  it("strips bidi controls, zero-width space and BOM", () => {
    expect(name("‮abc‬")).toBe("abc");
    expect(name("a⁦b⁩c")).toBe("abc");
    expect(name("a​b﻿c")).toBe("abc");
  });

  it("keeps ZWJ and ZWNJ", () => {
    expect(name("a‍b")).toBe("a‍b");
    expect(name("a‌b")).toBe("a‌b");
  });

  it("refuses NUL and other control characters", () => {
    expect(name("a\u0000b")).toBeNull();
    expect(name("a\u0007b")).toBeNull();
  });

  it("refuses empty and over-long names, counting characters not bytes", () => {
    expect(name("")).toBeNull();
    expect(name("   ")).toBeNull();
    expect(name("​")).toBeNull();
    expect(name("a".repeat(30))).not.toBeNull();
    expect(name("a".repeat(31))).toBeNull();
    expect(name("🎤".repeat(30))).not.toBeNull();
    expect(name("🎤".repeat(31))).toBeNull();
  });

  it("allows duplicate names (identity is the participant id)", () => {
    expect(name("Joy")).toBe(name("Joy"));
  });
});
