import { describe, expect, it } from "vitest";
import { Readable } from "node:stream";
import { commit, digits, newIdentity, nonce, open, openStream, seal, sealStream, sealedSize, securityCode, sharedKey, sign, verify } from "../src/pair-crypto.js";

const a = newIdentity();
const b = newIdentity();

describe("pairing codes", () => {
  // The code to check later must be the same on both laptops, and differ if either saw another key for the other.
  it("give both laptops the same security code, which a different key changes", () => {
    const code = securityCode(a.publicKey, b.publicKey);
    expect(code).toMatch(/^[0-9]{12}$/);
    expect(securityCode(b.publicKey, a.publicKey)).toBe(code);
    expect(securityCode(a.publicKey, newIdentity().publicKey)).not.toBe(code);
  });

  it("are the same 6 digits on both screens", () => {
    const [na, nb] = [nonce(), nonce()];
    const code = digits(a.publicKey, b.publicKey, na, nb);
    expect(code).toMatch(/^[0-9]{6}$/);
    expect(digits(a.publicKey, b.publicKey, na, nb)).toBe(code);
  });

  // The whole point of comparing codes: a device in the middle pairs with each side under its own key, so each
  // side computes from a different key pair and the two screens disagree.
  it("differ when someone in the middle swapped a key", () => {
    let same = 0;
    for (let i = 0; i < 50; i++) {
      const m = newIdentity();
      const [na, nb, nm1, nm2] = [nonce(), nonce(), nonce(), nonce()];
      if (digits(a.publicKey, m.publicKey, na, nm1) === digits(m.publicKey, b.publicKey, nm2, nb)) same++;
    }
    expect(same).toBe(0);
  });

  // The asked side commits before seeing the asker's value; revealing a different value must be caught.
  it("catch a reveal that doesn't match its commitment", () => {
    const n = nonce();
    expect(commit(b.publicKey, n)).toBe(commit(b.publicKey, n));
    expect(commit(b.publicKey, nonce())).not.toBe(commit(b.publicKey, n));
    expect(commit(b.publicKey, n)).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(nonce()).toMatch(/^[A-Za-z0-9_-]{22}$/);
  });
});

describe("signed requests between paired devices", () => {
  const request = { method: "POST", path: "/api/v1/peer/events", body: '{"type":"read"}', at: 1_764_900_000_000, nonce: "n1" };
  const signature = sign(a.privateKey, request);

  it("check out for the request that was signed", () => {
    expect(verify(a.publicKey, request, signature)).toBe(true);
  });

  it("fail for any other request or signer", () => {
    expect(verify(b.publicKey, request, signature)).toBe(false);
    for (const change of [{ method: "GET" }, { path: "/api/v1/peer/files/x" }, { body: "{}" }, { at: request.at + 1 }, { nonce: "n2" }]) {
      expect(verify(a.publicKey, { ...request, ...change }, signature)).toBe(false);
    }
    expect(verify(a.publicKey, request, "not-a-signature")).toBe(false);
  });
});

describe("sealing what paired laptops send", () => {
  const c = newIdentity();
  const ab = sharedKey(a, b.publicKey);

  it("gives both laptops the same key, and any other laptop a different one", () => {
    expect(sharedKey(b, a.publicKey)).toEqual(ab);
    expect(sharedKey(c, a.publicKey)).not.toEqual(ab);
  });

  it("hides the text and opens it only with the pair's key", () => {
    const sealed = seal(ab, "Hi John", "from-a");
    expect(sealed).not.toContain("Hi John");
    expect(Buffer.from(sealed, "base64url").toString("latin1")).not.toContain("Hi John");
    expect(open(sharedKey(b, a.publicKey), sealed, "from-a").toString()).toBe("Hi John");
    expect(() => open(sharedKey(c, a.publicKey), sealed, "from-a")).toThrow();
  });

  it("looks different each time, so repeats can't be spotted", () => {
    expect(seal(ab, "same", "x")).not.toBe(seal(ab, "same", "x"));
  });

  it("refuses a sealed message with one byte changed, or labelled for something else", () => {
    const bytes = Buffer.from(seal(ab, "Hi John", "from-a"), "base64url");
    bytes[bytes.length - 20] ^= 1;
    expect(() => open(ab, bytes.toString("base64url"), "from-a")).toThrow();
    expect(() => open(ab, seal(ab, "Hi John", "from-a"), "from-b")).toThrow();
  });

  const collect = async (stream: AsyncIterable<Buffer>) => {
    const parts: Buffer[] = [];
    for await (const part of stream) parts.push(part);
    return Buffer.concat(parts);
  };
  const file = Buffer.from("a big file ".repeat(20_000)); // more than three 64 KB pieces

  it("streams a file sealed piece by piece, of a size known beforehand", async () => {
    const sealed = await collect(Readable.from([file]).pipe(sealStream(ab, "file-1")));
    expect(sealed.length).toBe(sealedSize(file.length));
    expect(sealed.includes("a big file")).toBe(false);
    expect(await collect(Readable.from([sealed]).pipe(openStream(ab, "file-1", file.length)))).toEqual(file);
    const empty = await collect(Readable.from([Buffer.alloc(0)]).pipe(sealStream(ab, "file-2")));
    expect(empty.length).toBe(sealedSize(0));
    expect(await collect(Readable.from([empty]).pipe(openStream(ab, "file-2", 0)))).toEqual(Buffer.alloc(0));
  });

  it("refuses a file cut short, with a piece changed, or under another file's label", async () => {
    const sealed = await collect(Readable.from([file]).pipe(sealStream(ab, "file-1")));
    const read = (bytes: Buffer, label = "file-1") => collect(Readable.from([bytes]).pipe(openStream(ab, label, file.length)));
    await expect(read(sealed.subarray(0, sealed.length - 70_000))).rejects.toThrow();
    const changed = Buffer.from(sealed);
    changed[100_000] ^= 1;
    await expect(read(changed)).rejects.toThrow();
    await expect(read(sealed, "file-9")).rejects.toThrow();
  });
});
