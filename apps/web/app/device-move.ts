import { PROTOCOL_VERSION, routes, type HandoverClaimed } from "@landrop/protocol";

/**
 * Keeping a phone the same device when its page moves: to the computer's .local name (which survives the
 * router giving the computer a new address), or onto a new phone with Face ID. Browsers keep a page's saved
 * data per address and per phone, so the host carries the identity across.
 */

/** LANDrop's website, where passkeys can live (they need HTTPS); it only asks the phone, and keeps nothing. */
const PASSKEY_PAGE = "https://landdrop.vercel.app/passkey";

/** What the address brought: a hand-over code, a Face ID answer, and whether the name still needs choosing. */
export interface Arrival {
  handover?: string;
  passkey?: PasskeyAnswer;
  welcome: boolean;
}

export type PasskeyAnswer =
  | { mode: "create"; challenge: string; credentialId: string; publicKey: string; clientDataJSON: string }
  | { mode: "get"; challenge: string; credentialId: string; clientDataJSON: string; authenticatorData: string; signature: string };

/** Reads what this page was opened with, and takes it out of the address so a reload doesn't use it again. */
export function takeArrival(): Arrival {
  const url = new URL(location.href);
  const handover = url.searchParams.get("handover") ?? undefined;
  const welcome = url.searchParams.get("welcome") === "1";
  let passkey: PasskeyAnswer | undefined;
  try {
    const raw = url.searchParams.get("passkey");
    if (raw) passkey = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(raw.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0))));
  } catch {
    // Not an answer from LANDrop's page: ignored.
  }
  if (handover || passkey || url.searchParams.has("welcome")) {
    for (const key of ["handover", "passkey", "welcome"]) url.searchParams.delete(key);
    history.replaceState(history.state, "", url);
  }
  return { handover, passkey, welcome };
}

/** Takes on the settings handed over from the page at the computer's other address; returns the device to become. */
export async function claimHandover(base: string, code: string): Promise<Omit<HandoverClaimed, "storage"> | undefined> {
  try {
    const res = await fetch(base + routes.handoverClaim, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) });
    if (!res.ok) return undefined;
    const { storage, ...identity } = (await res.json()) as HandoverClaimed;
    for (const [key, value] of Object.entries(storage)) localStorage.setItem(key, value);
    return identity;
  } catch {
    return undefined;
  }
}

const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const isStandalone = () => matchMedia("(display-mode: standalone)").matches || !!(navigator as { standalone?: boolean }).standalone;

/**
 * Whether to try the .local address: an iPhone in Safari on the computer's numeric address. iPhones find
 * .local names reliably (Android doesn't); a Home Screen app keeps the address it was added from, so the
 * move happens in Safari, before adding it. Tried once per visit.
 */
export function shouldTryLocalName(): boolean {
  if (!isIos() || isStandalone() || !/^\d+\.\d+\.\d+\.\d+$/.test(location.hostname)) return false;
  try {
    if (sessionStorage.getItem("landrop.local-tried")) return false;
    sessionStorage.setItem("landrop.local-tried", "1");
  } catch {
    return false;
  }
  return true;
}

/**
 * Moves this page to the computer's .local name when this phone can reach it, carrying the device across.
 * Resolves false (and stays) when it can't; otherwise the page goes away.
 */
export async function moveToLocalName(base: string, token: string, welcome: boolean): Promise<boolean> {
  try {
    const health = (await (await fetch(base + routes.health, { signal: AbortSignal.timeout(2000) })).json()) as { host?: string };
    if (!health.host) return false;
    const name = health.host.endsWith(".local") ? health.host : `${health.host}.local`;
    const target = `${location.protocol}//${name}${location.port ? `:${location.port}` : ""}`;
    const there = (await (await fetch(target + routes.health, { signal: AbortSignal.timeout(2000) })).json()) as { protocolVersion?: number };
    if (there.protocolVersion !== PROTOCOL_VERSION) return false;
    const storage: Record<string, string> = {};
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)!;
      storage[key] = localStorage.getItem(key)!;
    }
    const res = await fetch(base + routes.handover, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ storage }),
    });
    if (!res.ok) return false;
    const { code } = (await res.json()) as { code: string };
    location.replace(`${target}/?handover=${encodeURIComponent(code)}${welcome ? "&welcome=1" : ""}${location.hash}`);
    return true;
  } catch {
    return false;
  }
}

/** "Face ID" on iPhone, the fingerprint on Android, a passkey elsewhere: what the phone will ask for. */
export function passkeyLabel(): string {
  if (isIos()) return "Face ID";
  if (/Android/.test(navigator.userAgent)) return "your fingerprint";
  return "a passkey";
}

/**
 * Goes to LANDrop's website to make a passkey for this device ("create") or use one to restore a device
 * ("get"). The website sends the phone's signed answer back to this page, which hands it to the host.
 */
export async function startPasskey(base: string, mode: "create" | "get", token: string, device: { id: string; name: string }): Promise<string | undefined> {
  try {
    const res = await fetch(base + routes.passkeyChallenge, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ purpose: mode }),
    });
    if (!res.ok) return "AirVite couldn't start that. Try again.";
    const { challenge, host } = (await res.json()) as { challenge: string; host: string };
    const params = new URLSearchParams({ mode, challenge, host, back: location.origin + location.pathname });
    if (mode === "create") {
      params.set("user", device.id);
      params.set("name", device.name);
    }
    location.assign(`${PASSKEY_PAGE}#${params}`);
    return undefined;
  } catch {
    return "AirVite couldn't start that. Try again.";
  }
}

/** Hands the phone's answer to the host: keeps a new passkey, or gives back the device it belongs to. */
export async function finishPasskey(
  base: string,
  answer: PasskeyAnswer,
  token: string,
): Promise<{ restored?: { deviceId: string; deviceSecret: string; name: string }; error?: string }> {
  const { mode, ...body } = answer;
  try {
    const res = await fetch(base + (mode === "create" ? routes.passkeyRegister : routes.passkeyRestore), {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) return { error: ((await res.json().catch(() => ({}))) as { message?: string }).message ?? "That didn't work. Try again." };
    return mode === "get" ? { restored: await res.json() } : {};
  } catch {
    return { error: "AirVite couldn't reach the computer. Try again." };
  }
}
