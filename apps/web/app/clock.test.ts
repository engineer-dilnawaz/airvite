import { describe, expect, it } from "vitest";
import { formatClock } from "./voice";

/** A length reads as the phones show it: minutes and seconds, and from an hour, hours too (Android clock()). */
describe("a length", () => {
  it("is m:ss under an hour and h:mm:ss from one", () => {
    expect(formatClock(0)).toBe("0:00");
    expect(formatClock(59.9)).toBe("0:59");
    expect(formatClock(3599)).toBe("59:59");
    expect(formatClock(3600)).toBe("1:00:00");
    expect(formatClock(6755)).toBe("1:52:35");
    expect(formatClock(36_005)).toBe("10:00:05");
    expect(formatClock(-3)).toBe("0:00");
  });
});
