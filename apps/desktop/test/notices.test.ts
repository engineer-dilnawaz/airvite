import { describe, expect, it } from "vitest";
import { isNewer, newestBeta, releaseFrom } from "../src/notices";

const asset = (name: string) => ({ name, browser_download_url: `https://github.com/x/${name}`, digest: "sha256:" + "a".repeat(64) });
const release = (tag: string, prerelease: boolean, names: string[]) => ({ tag_name: tag, html_url: `https://github.com/x/${tag}`, prerelease, assets: names.map(asset) });

describe("AirVite Test's updates", () => {
  // GitHub lists newest first. The beta must only ever move to another beta: a release for everyone carries AirVite's
  // installer, not AirVite Test's, and installing it would put AirVite over nothing while the beta stays behind.
  const list = [
    release("v0.2.27", false, ["LANDrop-mac-arm64.dmg", "LANDrop-win-x64.exe"]),
    release("v0.2.27-beta.4", true, ["AirVite-Test-mac-arm64.dmg"]),
    release("v0.2.27-beta.3", true, ["AirVite-Test-mac-arm64.dmg", "AirVite-Test-win-x64.exe"]),
  ];

  it("takes the newest beta pre-release that has this computer's AirVite Test installer", () => {
    expect(newestBeta(list, "darwin", "arm64")).toMatchObject({ version: "0.2.27-beta.4", installerUrl: "https://github.com/x/AirVite-Test-mac-arm64.dmg" });
    expect(newestBeta(list, "win32", "x64")?.version).toBe("0.2.27-beta.3");
    expect(newestBeta(list, "darwin", "x64")).toBeUndefined();
  });

  it("never hands AirVite the beta's installer", () => {
    expect(releaseFrom(list[1], "darwin", "arm64").installerUrl).toBeUndefined();
  });

  it("orders betas after the release before them and before their own release", () => {
    expect(isNewer("0.2.27-beta.2", "0.2.27-beta.1")).toBe(true);
    expect(isNewer("0.2.27-beta.10", "0.2.27-beta.9")).toBe(true);
    expect(isNewer("0.2.27-beta.1", "0.2.26")).toBe(true);
    expect(isNewer("0.2.27", "0.2.27-beta.5")).toBe(true);
    expect(isNewer("0.2.27-beta.5", "0.2.27")).toBe(false);
    expect(isNewer("0.2.10", "0.2.9")).toBe(true);
    expect(isNewer("0.2.9", "0.2.9")).toBe(false);
  });
});
