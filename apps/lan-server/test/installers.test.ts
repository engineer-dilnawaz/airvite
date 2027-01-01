import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { routes } from "@landrop/protocol";
import { buildApp } from "../src/app.js";
import { appJump, osOf } from "../src/installers.js";

const MAC_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
const ANDROID_UA = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36";
const IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

let app: Awaited<ReturnType<typeof buildApp>> | undefined;
afterEach(() => app?.close());

/** A laptop whose build has the Android app and which kept the Mac installer it updated with; a secret sits beside them. */
async function laptop({ kept = true } = {}) {
  const root = await mkdtemp(join(tmpdir(), "landrop-installers-"));
  const webDir = join(root, "web");
  const installersDir = join(root, "installers");
  await mkdir(webDir, { recursive: true });
  await mkdir(installersDir, { recursive: true });
  await writeFile(join(webDir, "index.html"), "<!doctype html><title>LANDrop</title>");
  await writeFile(join(webDir, "LANDrop.apk"), "apk");
  if (kept) await writeFile(join(installersDir, "LANDrop-mac-arm64.dmg"), "dmg-bytes");
  await writeFile(join(installersDir, "notes.txt"), "not an installer");
  await writeFile(join(root, "secret.db"), "private history");
  app = await buildApp({ dataDir: join(root, "data"), webDir, installersDir });
  return app;
}

// Without the internet (GitHub down, no Wi-Fi uplink) a friend on the same Wi-Fi can still install LANDrop from this laptop.
describe("Get LANDrop", () => {
  // The laptop kept it as LANDrop-… when it updated before the rename: still offered, and downloaded under AirVite's
  // name, whether the page linking to it is new or from before.
  it("serves the installer this laptop kept, as a download named AirVite, without the internet", async () => {
    const server = await laptop();
    for (const name of ["AirVite-mac-arm64.dmg", "LANDrop-mac-arm64.dmg"]) {
      const res = await server.inject(`${routes.getLanDrop}/${name}`);
      expect(res.statusCode).toBe(200);
      expect(res.body).toBe("dmg-bytes");
      expect(res.headers["content-disposition"]).toBe('attachment; filename="AirVite-mac-arm64.dmg"');
    }
  });

  // Phones from before the rename update from /LANDrop.apk; people download the same file as AirVite.apk.
  it("hands out the Android app as AirVite.apk", async () => {
    const res = await (await laptop()).inject("/AirVite.apk");
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe("apk");
    expect(res.headers["content-disposition"]).toBe('attachment; filename="AirVite.apk"');
  });

  it("links what this laptop has to itself and the rest to GitHub, leading with the visitor's system", async () => {
    const res = await (await laptop()).inject({ url: routes.getLanDrop, headers: { "user-agent": MAC_UA } });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("text/html");
    // The Mac visitor gets the kept Mac installer first, from this laptop…
    expect(res.body).toMatch(/class="primary" href="\/get\/AirVite-mac-arm64\.dmg"/);
    // …the Android app from the web app's files…
    expect(res.body).toContain('href="/AirVite.apk"');
    // …and what this laptop doesn't have from GitHub, saying it needs the internet.
    expect(res.body).toContain("https://github.com/engineer-dilnawaz/airvite/releases/latest/download/AirVite-win-x64.exe");
    expect(res.body).toContain("needs internet");
  });

  it("falls back to GitHub for a Mac when this laptop never kept an installer", async () => {
    const res = await (await laptop({ kept: false })).inject({ url: routes.getLanDrop, headers: { "user-agent": MAC_UA } });
    expect(res.body).not.toContain("/get/AirVite-mac-arm64.dmg");
    expect(res.body).toContain("releases/latest/download/AirVite-mac-arm64.dmg");
    expect((await app!.inject(`${routes.getLanDrop}/AirVite-mac-arm64.dmg`)).statusCode).toBe(404);
  });

  it("serves only the release's installer names: anything else in the folder or beside it stays unreachable", async () => {
    const server = await laptop();
    for (const url of [
      `${routes.getLanDrop}/notes.txt`,
      `${routes.getLanDrop}/LANDrop-win-x64.exe`, // allowed name, but this laptop doesn't have it
      `${routes.getLanDrop}/..%2Fsecret.db`,
      `${routes.getLanDrop}/..%2F..%2Fsecret.db`,
      `${routes.getLanDrop}/%2e%2e%2fsecret.db`,
      `${routes.getLanDrop}/LANDrop-mac-arm64.dmg%2F..%2F..%2Fsecret.db`,
      `${routes.getLanDrop}/`,
    ]) {
      const res = await server.inject(url);
      expect(res.statusCode, url).toBe(404);
      expect(res.body).not.toContain("private history");
      expect(res.body).not.toContain("not an installer");
    }
  });

  it("is read-only", async () => {
    const server = await laptop();
    for (const method of ["PUT", "POST", "DELETE"] as const) {
      expect((await server.inject({ method, url: `${routes.getLanDrop}/LANDrop-mac-arm64.dmg` })).statusCode).toBeGreaterThanOrEqual(404);
    }
    expect((await server.inject(`${routes.getLanDrop}/LANDrop-mac-arm64.dmg`)).body).toBe("dmg-bytes");
  });

  it("refuses a public website's page, like the rest of the server", async () => {
    const res = await (await laptop()).inject({ url: routes.getLanDrop, headers: { origin: "https://evil.example" } });
    expect(res.statusCode).toBe(403);
  });

  it("tells iPhones there's nothing to install", async () => {
    const res = await (await laptop()).inject({ url: routes.getLanDrop, headers: { "user-agent": IPHONE_UA } });
    expect(res.body).toContain("Nothing to install");
    expect(res.body).toMatch(/class="primary" href="\/"/);
  });

  it("picks the system from the browser", () => {
    expect(osOf(ANDROID_UA)).toBe("android");
    expect(osOf(IPHONE_UA)).toBe("ios");
    expect(osOf(MAC_UA)).toBe("mac");
    expect(osOf("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe("windows");
    expect(osOf(undefined)).toBeUndefined();
  });
});

describe("appJump", () => {
  it("sends an Android browser into the app, coming back to the page (not round again) when the app isn't there", () => {
    const link = appJump(ANDROID_UA, "192.168.0.42:4545", false)!;
    expect(link).toBe("intent://join?at=192.168.0.42%3A4545#Intent;scheme=airvite;S.browser_fallback_url=http%3A%2F%2F192.168.0.42%3A4545%2F%3Fweb%3D1;end");
    // The fallback asks for the page by name, which never jumps, or a phone without the app would loop.
    expect(appJump(ANDROID_UA, "192.168.0.42:4545", true)).toBeUndefined();
  });

  it("leaves other systems and Firefox on the page", () => {
    expect(appJump(MAC_UA, "192.168.0.42:4545", false)).toBeUndefined();
    expect(appJump(IPHONE_UA, "192.168.0.42:4545", false)).toBeUndefined();
    expect(appJump("Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0", "192.168.0.42:4545", false)).toBeUndefined();
  });

  it("never puts a host header that isn't a plain address into the link", () => {
    expect(appJump(ANDROID_UA, "evil.example;S.browser_fallback_url=https://evil", false)).toBeUndefined();
    expect(appJump(ANDROID_UA, "a/b", false)).toBeUndefined();
    expect(appJump(ANDROID_UA, undefined, false)).toBeUndefined();
  });

  it("redirects only the page itself", async () => {
    const app = await buildApp({ dataDir: await mkdtemp(join(tmpdir(), "landrop-jump-")) });
    try {
      const page = await app.inject({ url: "/", headers: { "user-agent": ANDROID_UA, host: "192.168.0.42:4545" } });
      expect(page.statusCode).toBe(302);
      expect(page.headers.location).toMatch(/^intent:\/\/join\?at=/);
      const web = await app.inject({ url: "/?web=1", headers: { "user-agent": ANDROID_UA, host: "192.168.0.42:4545" } });
      expect(web.statusCode).not.toBe(302);
    } finally {
      await app.close();
    }
  });
});
