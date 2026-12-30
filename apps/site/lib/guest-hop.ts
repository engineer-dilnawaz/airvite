// The guest join hop (docs/superpowers/specs/2026-12-27-guest-v0-contract.md, "Join"): a host's QR opens this site at
// /g#h=<host:port>&i=<inviteId>&k=<inviteKey>&g=<host identity public key>. Everything after `#` stays in the browser;
// only the host's tag (a hash of `g`) reaches this site, to work out this browser's guest pass for that host. The page
// then moves on to the host's own page on the Wi-Fi, http://<host:port>/g#i=…&k=…&p=<sealed pass>, or without `p` when
// this site can't give a pass in time.
//
// The pass never leaves this (https) page in the clear: it's sealed to the host's identity key `g` together with the
// address `h` and invite id `i` it's for (sealPass). The page at `h` is plain http and anyone's code could be there (a
// link made with someone else's `h`): it gets only the sealed pass, which only the holder of `g` opens, and the real
// host takes the pass only when the sealed address is its own and the invite is the one joining.

/** How long the page waits for a pass before going on to the host without one (the host then asks its owner). */
export const PASS_WAIT_MS = 3000;

export const TAG = /^[A-Za-z0-9_-]{22}$/;
const HOST_KEY = /^[A-Za-z0-9_-]{87}$/;
const INVITE_ID = /^[A-Za-z0-9_-]{22}$/;
const INVITE_KEY = /^[A-Za-z0-9_-]{43}$/;
export const PASS = /^[A-Za-z0-9_-]{43}$/;

/**
 * Whether `h` is a host the hop may send a browser to: a private-LAN IPv4 address (10/8, 172.16/12, 192.168/16) or a
 * `.local` name, with a port. Anything else (a public address, a domain, a user:pass@, a path) is refused, so this site
 * can't be used to send someone anywhere else.
 */
export function isLanHost(h: string): boolean {
  const m = /^(?:(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})|([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.local)):(\d{1,5})$/.exec(h);
  if (!m) return false;
  const port = Number(m[6]);
  if (port < 1 || port > 65535 || m[6].startsWith("0")) return false;
  if (m[5]) return true;
  const [a, b, c, d] = [m[1], m[2], m[3], m[4]].map((x) => (x.length > 1 && x.startsWith("0") ? NaN : Number(x)));
  if (![a, b, c, d].every((x) => x >= 0 && x <= 255)) return false;
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

export function b64u(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export function unb64u(text: string): Uint8Array {
  const bin = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
const utf8 = (s: string) => new TextEncoder().encode(s);

/**
 * The site link's parts, checked: where to go on the Wi-Fi (without the pass), and the host's identity key. A guest
 * invite carries `i`; a share link (`share` true, apps/site /s) carries the share's id `s` instead, and `m=p` when it's
 * private. Either id is what the sealed pass names as `i`.
 */
export function hopOf(hash: string, share = false): { direct: string; h: string; i: string; hostKey: Uint8Array } | null {
  const at = new URLSearchParams(hash.replace(/^#/, ""));
  const h = at.get("h") ?? "";
  const i = at.get(share ? "s" : "i") ?? "";
  const k = at.get("k") ?? "";
  const g = at.get("g") ?? "";
  if (!isLanHost(h) || !INVITE_ID.test(i) || !INVITE_KEY.test(k) || !HOST_KEY.test(g)) return null;
  const hostKey = unb64u(g);
  if (hostKey.length !== 65 || hostKey[0] !== 4) return null;
  const direct = share ? `http://${h}/g#s=${i}&k=${k}${at.get("m") === "p" ? "&m=p" : ""}` : `http://${h}/g#i=${i}&k=${k}`;
  return { direct, h, i, hostKey };
}

/** The tag a pass is worked out for: SHA-256("airvite-guest-host/2 " ‖ host identity key), base64url, 22 chars. */
export async function tagOf(hostKey: Uint8Array): Promise<string> {
  return b64u(new Uint8Array(await crypto.subtle.digest("SHA-256", concat(utf8("airvite-guest-host/2 "), hostKey)))).slice(0, 22);
}

/**
 * The pass sealed to the host's identity key with where it's for: b64u(E ‖ AES-256-GCM(key, 12 zero bytes, JSON
 * {p, h, i})), E a fresh P-256 key's public point, key = HKDF-SHA256(ECDH(e, hostKey).x, salt E ‖ hostKey,
 * "airvite-guest-pass/1 seal"). `eph` only for the shared test vectors.
 */
export async function sealPass(hostKey: Uint8Array, what: { p: string; h: string; i: string }, eph?: CryptoKeyPair): Promise<string> {
  const subtle = crypto.subtle;
  const pair = eph ?? (await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]));
  const E = new Uint8Array(await subtle.exportKey("raw", pair.publicKey));
  const G = await subtle.importKey("raw", hostKey as BufferSource, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = await subtle.deriveBits({ name: "ECDH", public: G }, pair.privateKey, 256);
  const ikm = await subtle.importKey("raw", shared, "HKDF", false, ["deriveKey"]);
  const key = await subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: concat(E, hostKey) as BufferSource, info: utf8("airvite-guest-pass/1 seal") as BufferSource },
    ikm,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"],
  );
  const sealed = await subtle.encrypt({ name: "AES-GCM", iv: new Uint8Array(12) }, key, utf8(JSON.stringify({ p: what.p, h: what.h, i: what.i })) as BufferSource);
  return b64u(concat(E, new Uint8Array(sealed)));
}

/**
 * Where the browser goes: the host's page with this browser's pass sealed to that host, or without it when the pass
 * can't be had within `waitMs` (no internet, this site down) or sealed: the host then asks its owner whether this is
 * someone from before. Null for a link that isn't one of ours.
 */
export async function hopTo(hash: string, getPass: (tag: string, signal: AbortSignal) => Promise<unknown>, waitMs = PASS_WAIT_MS, share = false): Promise<string | null> {
  const hop = hopOf(hash, share);
  if (!hop) return null;
  const stop = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const pass = await Promise.race([
      tagOf(hop.hostKey).then((tag) => getPass(tag, stop.signal)),
      new Promise<undefined>((done) => {
        timer = setTimeout(() => {
          stop.abort();
          done(undefined);
        }, waitMs);
      }),
    ]);
    if (typeof pass !== "string" || !PASS.test(pass)) return hop.direct;
    return `${hop.direct}&p=${await sealPass(hop.hostKey, { p: pass, h: hop.h, i: hop.i })}`;
  } catch {
    return hop.direct;
  } finally {
    clearTimeout(timer);
  }
}
