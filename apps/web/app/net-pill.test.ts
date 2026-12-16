import { describe, expect, it } from "vitest";
import { netPillAfter } from "./connection-bar";

// The laptop's own window says what its network is doing, as the Android app does: nothing while all is
// well, so the pill only ever appears for a change the person should know about.
describe("the laptop window's network pill", () => {
  it("says switching and No Wi-Fi as they happen", () => {
    expect(netPillAfter("local", "switching")).toBe("switching");
    expect(netPillAfter("switching", "none")).toBe("none");
  });

  it("says Back on Wi-Fi only after having been off it", () => {
    expect(netPillAfter("none", "local")).toBe("back");
    expect(netPillAfter("switching", "local")).toBe("back");
  });

  it("shows nothing while the laptop stays on its Wi-Fi", () => {
    expect(netPillAfter("local", "local")).toBeUndefined();
  });
});
