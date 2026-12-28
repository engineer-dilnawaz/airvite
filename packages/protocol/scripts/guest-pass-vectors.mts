// Writes fixtures/guest-pass-vectors.json: one guest pass sealed by the site's hop page to a host's identity key, from
// fixed secrets, so the site (WebCrypto), the laptop (node:crypto) and the phone (platform crypto) are checked against
// the same bytes. Run: npx tsx packages/protocol/scripts/guest-pass-vectors.mts
//
// Sealed pass = b64u(E ‖ AES-256-GCM(key, nonce = 12 zero bytes, plain)), E = the sealer's ephemeral P-256 public point
// (uncompressed, 65 bytes), key = HKDF-SHA256(ikm = ECDH(e, G).x, salt = E ‖ G, info = "airvite-guest-pass/1 seal"),
// G = the host's identity public point. Each seal has a fresh E, so the key (and its zero nonce) is used once.
import { createCipheriv, createECDH, hkdfSync } from "node:crypto";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const hostSecret = Buffer.from("1f".repeat(32), "hex");
const ephSecret = Buffer.from("2e".repeat(32), "hex");
const host = createECDH("prime256v1");
host.setPrivateKey(hostSecret);
const eph = createECDH("prime256v1");
eph.setPrivateKey(ephSecret);
const G = host.getPublicKey();
const E = eph.getPublicKey();
const shared = eph.computeSecret(G);
const key = Buffer.from(hkdfSync("sha256", shared, Buffer.concat([E, G]), "airvite-guest-pass/1 seal", 32));
const plain = JSON.stringify({ p: "P".repeat(43), h: "192.168.0.5:4545", i: "A".repeat(22) });
const c = createCipheriv("aes-256-gcm", key, Buffer.alloc(12));
const sealed = Buffer.concat([E, c.update(plain, "utf8"), c.final(), c.getAuthTag()]).toString("base64url");
const tag = (await import("node:crypto")).createHash("sha256").update(Buffer.concat([Buffer.from("airvite-guest-host/2 "), G])).digest("base64url").slice(0, 22);

const out = join(dirname(fileURLToPath(import.meta.url)), "../fixtures/guest-pass-vectors.json");
writeFileSync(out, `${JSON.stringify({ hostSecret: hostSecret.toString("hex"), hostPub: G.toString("base64url"), ephSecret: ephSecret.toString("hex"), ephPub: E.toString("base64url"), plain, sealed, tag }, null, 2)}\n`);
console.log(out);
