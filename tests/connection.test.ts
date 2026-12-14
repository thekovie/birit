import { describe, expect, it } from "vitest";
import { connectionState } from "@/lib/connection";

describe("connectionState", () => {
  it("says offline whenever the phone is offline", () => {
    expect(connectionState(false, false)).toBe("offline");
    expect(connectionState(false, true)).toBe("offline");
  });
  it("only says reconnecting after the stream has been down a while", () => {
    expect(connectionState(true, false)).toBe("ok");
    expect(connectionState(true, true)).toBe("reconnecting");
  });
});
