import { execFile } from "node:child_process";

/** Whether macOS lets LANDrop read the Wi-Fi's name: "ask" until the user decides, "off" with Location Services off. */
export type WifiLocation = "allowed" | "denied" | "ask" | "off";

/** The Wi-Fi name module (native/mac/wifi), loaded into LANDrop itself: macOS gives Location access to apps, not helpers. */
interface WifiModule {
  location(): WifiLocation;
  ask(): void;
  name(): string | undefined;
}

/**
 * Reads the Wi-Fi's name with the module at `path`. `ask` shows macOS's Location prompt when it hasn't been answered,
 * and settles once it is, or after two minutes with no answer. Undefined when the module can't load; never throws.
 */
export function wifiReader(path: string) {
  let module: WifiModule;
  try {
    const loaded = { exports: {} as WifiModule };
    process.dlopen(loaded, path);
    module = loaded.exports;
  } catch (err) {
    console.error("LANDrop couldn't load its Wi-Fi name module:", err);
    return undefined;
  }
  const read = () => {
    try {
      const name = module.name()?.trim().slice(0, 64);
      return { location: module.location(), name: name || undefined };
    } catch {
      return {};
    }
  };
  return async (ask = false): Promise<{ location?: WifiLocation; name?: string }> => {
    if (!ask || read().location !== "ask") return read();
    try {
      module.ask();
    } catch {
      return read();
    }
    // macOS answers the prompt to the app without a callback here; its answer is a local read, so a short wait each time.
    for (let waited = 0; waited < 120_000 && read().location === "ask"; waited += 500) await new Promise((resolve) => setTimeout(resolve, 500));
    return read();
  };
}

/**
 * The Wi-Fi's name on Windows, from netsh. Since Windows 11 24H2 it's told only with "Let desktop apps access your
 * location" on, and there's no prompt to show: `ask` reads it again, and LANDrop opens Location settings instead.
 * No location on a PC without Wi-Fi, so nothing is shown about it there.
 */
export function windowsWifiReader() {
  return (_ask?: boolean): Promise<{ location?: WifiLocation; name?: string }> =>
    new Promise((resolve) =>
      execFile("netsh", ["wlan", "show", "interfaces"], { timeout: 3_000, windowsHide: true }, (_err, stdout) => {
        const out = String(stdout ?? "");
        // Its words for it (English Windows); any language says "location" somewhere in it only then.
        if (/location/i.test(out) && !/^\s*SSID\s*:/m.test(out)) return resolve({ location: "denied" });
        const name = out.match(/^\s*SSID\s*: (.+)$/m)?.[1]?.trim().slice(0, 64);
        resolve(/^\s*Name\s*:/m.test(out) ? { location: "allowed", name: name || undefined } : {});
      }),
    );
}
