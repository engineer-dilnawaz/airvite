import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { netSettler, SETTLE_MS, type NetState } from "../src/net-state.js";

// The laptop's own window says what its network is doing, the way the phones do: a dropped Wi-Fi
// shouldn't flash "No Wi-Fi" when the computer is only on its way to the next one.
describe("the host window's network state", () => {
  let said: NetState[];
  beforeEach(() => {
    vi.useFakeTimers();
    said = [];
  });
  afterEach(() => vi.useRealTimers());

  it("shows switching while Wi-Fi drops, and only says No Wi-Fi once it has settled", () => {
    const net = netSettler("home", (s) => said.push(s));
    net.seen(undefined);
    expect(said).toEqual(["switching"]);
    vi.advanceTimersByTime(SETTLE_MS - 1);
    expect(net.state()).toBe("switching");
    vi.advanceTimersByTime(1);
    expect(said).toEqual(["switching", "none"]);
  });

  it("is back on Wi-Fi as soon as a network turns up, without waiting out the settle", () => {
    const net = netSettler("home", (s) => said.push(s));
    net.seen(undefined);
    net.seen("home");
    expect(said).toEqual(["switching", "local"]);
    vi.advanceTimersByTime(SETTLE_MS);
    expect(said).toEqual(["switching", "local"]);
  });

  it("calls a move to another Wi-Fi final after the settle", () => {
    const net = netSettler("home", (s) => said.push(s));
    net.seen("office");
    vi.advanceTimersByTime(SETTLE_MS);
    expect(said).toEqual(["switching", "local"]);
  });

  it("says nothing for the same Wi-Fi seen again", () => {
    const net = netSettler("home", (s) => said.push(s));
    net.seen("home");
    expect(said).toEqual([]);
  });

  it("starts on none when the computer has no network, and comes back without a switch", () => {
    const net = netSettler(undefined, (s) => said.push(s));
    expect(net.state()).toBe("none");
    net.seen("home");
    expect(said).toEqual(["local"]);
  });
});
