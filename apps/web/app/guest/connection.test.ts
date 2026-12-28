import { describe, expect, it } from "vitest";
import { FrameCipher } from "@landrop/protocol/guest-crypto";
import { inviteOf, planShare, pullFrames, pullRange, rid } from "./connection";

const key = new Uint8Array(32).fill(3);
/** What the phone makes of the frames: each opened in order with the same key, as its req and bytes. */
const opened = (frames: Uint8Array[]) => {
  const phone = new FrameCipher(key);
  return frames.map((f) => {
    const o = phone.open(f);
    if (o.kind !== "pull") throw new Error("not a pull answer");
    return o;
  });
};

/** The phone rebuilds a guest's file from these frames, so a wrong req, a lost byte or a missing end frame stalls the stream. */
describe("answering a pull", () => {
  it("seals the bytes in 256 KB pieces tagged with the req, then an empty end frame", () => {
    const bytes = new Uint8Array(256 * 1024 * 2 + 10).map((_, i) => i % 251);
    const frames = opened([...pullFrames(new FrameCipher(key), 0xdeadbeef, bytes.buffer)]);
    expect(frames).toHaveLength(4);
    frames.forEach((f) => expect(f.req).toBe(0xdeadbeef));
    expect(frames.map((f) => f.payload.length)).toEqual([262144, 262144, 10, 0]);
    const joined = new Uint8Array(frames.slice(0, 3).flatMap((f) => Array.from(f.payload)));
    expect(joined).toEqual(bytes);
  });

  it("answers an empty range with just the end frame", () => {
    const frames = opened([...pullFrames(new FrameCipher(key), 7, new ArrayBuffer(0))]);
    expect(frames).toHaveLength(1);
    expect(frames[0]!.req).toBe(7);
    expect(frames[0]!.payload.length).toBe(0);
  });

  it("never reads past the file, and a range past its end reads nothing", () => {
    expect(pullRange(100, 90, 500)).toEqual({ start: 90, end: 99 });
    expect(pullRange(100, -5, 9)).toEqual({ start: 0, end: 9 });
    const past = pullRange(100, 200, 300);
    expect(past.end).toBeLessThan(past.start);
  });
});

/** The invite key must come from the address after `#` only, whole: a cut or missing one can't join. */
describe("reading the invite", () => {
  it("takes the invite id and its 32-byte key", () => {
    const k = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";
    const got = inviteOf(`#i=abc_DEF-1&k=${k}`);
    expect(got?.id).toBe("abc_DEF-1");
    expect(Array.from(got!.key)).toEqual(Array.from({ length: 32 }, (_, i) => i));
  });

  // The sealed pass is this browser's identity on this host, opened only there: passed on whole, never a cut one.
  it("takes the sealed guest pass from the site when there is one", () => {
    const k = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";
    const p = "P".repeat(180);
    expect(inviteOf(`#i=abc&k=${k}&p=${p}`)?.pass).toBe(p);
    expect(inviteOf(`#i=abc&k=${k}&p=${p}&x=1`)?.pass).toBe(p);
    expect(inviteOf(`#i=abc&k=${k}`)?.pass).toBeUndefined();
    expect(inviteOf(`#i=abc&k=${k}&p=${p}!`)?.pass).toBeUndefined();
    expect(inviteOf(`#i=abc&k=${k}&p=short`)?.pass).toBeUndefined();
  });

  it("refuses an old key-only link, a short key or none", () => {
    expect(inviteOf("#k=AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8")).toBeNull();
    expect(inviteOf("#i=abc&k=AAEC")).toBeNull();
    expect(inviteOf("")).toBeNull();
  });
});

/** The phone groups an album by its id, count and index, the same as the app's own albums. */
describe("sharing picked files", () => {
  it("puts photos and videos first as one album, other files after on their own", () => {
    const plan = planShare([{ type: "application/pdf" }, { type: "image/jpeg" }, { type: "video/mp4" }], () => "A");
    expect(plan.map((p) => p.file.type)).toEqual(["image/jpeg", "video/mp4", "application/pdf"]);
    expect(plan.map((p) => p.album)).toEqual([{ id: "A", count: 2, index: 0 }, { id: "A", count: 2, index: 1 }, undefined]);
  });

  it("a single photo is not an album", () => {
    expect(planShare([{ type: "image/png" }])[0].album).toBeUndefined();
  });

  it("ids are 16 letters and digits", () => {
    expect(rid()).toMatch(/^[A-Za-z0-9]{16}$/);
  });
});
