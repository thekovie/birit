import { describe, expect, it } from "vitest";
import { CODE_ALPHABET, formatRecoveryCode, isJoinCode, isRecoveryCode, normalizeCode } from "@/lib/join-code";
import { randomJoinCode, randomRecoveryCode } from "@/server/auth/credentials";

describe("join and recovery codes", () => {
  it("generates codes of the right length from the Crockford alphabet", () => {
    for (let i = 0; i < 200; i++) {
      expect(isJoinCode(randomJoinCode())).toBe(true);
      expect(isRecoveryCode(randomRecoveryCode())).toBe(true);
    }
    expect(CODE_ALPHABET).not.toMatch(/[ILOU]/);
  });

  it("forgives case, spaces, dashes and look-alike letters", () => {
    expect(normalizeCode(" k7p2-qx9m ")).toBe("K7P2QX9M");
    expect(normalizeCode("Il0O")).toBe("1100");
    expect(normalizeCode("U")).toBe("V");
  });

  it("rejects wrong lengths and characters", () => {
    expect(isJoinCode("ABC12")).toBe(false);
    expect(isJoinCode("ABC1234")).toBe(false);
    expect(isJoinCode("ABC12!")).toBe(false);
    expect(isRecoveryCode("ABC123")).toBe(false);
  });

  it("shows a recovery code in two groups of four", () => {
    expect(formatRecoveryCode("K7P2QX9M")).toBe("K7P2-QX9M");
  });
});
