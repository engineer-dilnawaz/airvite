import { readFileSync } from "node:fs";
import { createFile, Log, MP4BoxBuffer, type Movie } from "mp4box";
import { describe, expect, it } from "vitest";
import { contentRange } from "./connection";
import { Remux, streamPlan } from "./stream";

// A host's video or song plays on the guest page while it downloads: MSE needs fragmented MP4, and phones record plain
// MP4 or QuickTime, so the page remuxes it as the bytes arrive. If this breaks, guests can only watch a file they've
// fully unlocked, which a big video never is on a phone.

Log.setLogLevel(Log.error);
/** Three seconds of a tone, AAC in a plain (not fragmented) M4A, index first: what afconvert makes on a Mac. */
const tone = new Uint8Array(readFileSync(new URL("../../fixtures/tone.m4a", import.meta.url)));
/** A second of video with sound (H.264 and AAC in a plain MP4, from a stock clip via avconvert): what most videos are. */
const clip = new Uint8Array(readFileSync(new URL("../../fixtures/clip.mp4", import.meta.url)));

/** The file read a window at a time from wherever the remuxer asks, as the page reads ranges from the host. */
function remuxAll(file: Uint8Array, window: number) {
  const out: Uint8Array[] = [];
  let mime = "";
  let seconds = 0;
  const reads: number[] = [];
  const r = new Remux({
    init: (m, d, s) => ((mime = m), (seconds = s), out.push(d)),
    segment: (d) => out.push(d),
    error: (e) => {
      throw e;
    },
  });
  let pos = 0;
  while (pos < file.length && !r.finished && reads.length < 1000) {
    reads.push(pos);
    const end = Math.min(file.length, pos + window);
    pos = r.push(file.subarray(pos, end), pos) ?? end;
  }
  return { mime, seconds, out, reads, finished: r.finished, remux: r };
}

function parse(bytes: Uint8Array): Movie {
  const f = createFile();
  let info: Movie | undefined;
  f.onReady = (i: Movie) => (info = i);
  f.appendBuffer(MP4BoxBuffer.fromArrayBuffer(bytes.slice().buffer, 0));
  f.flush();
  return info!;
}
const joined = (parts: Uint8Array[]) => {
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.length;
  }
  return all;
};

/** Boxes at the top of an MP4: type, offset, size. */
function boxes(file: Uint8Array) {
  const v = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const list: Array<{ type: string; at: number; size: number }> = [];
  for (let at = 0; at < file.length; ) {
    const size = v.getUint32(at);
    list.push({ type: String.fromCharCode(...file.subarray(at + 4, at + 8)), at, size });
    at += size;
  }
  return list;
}

/** The same file with its index moved to the end, its chunk offsets moved to match: how many cameras write it. */
function indexLast(file: Uint8Array) {
  const list = boxes(file);
  const moov = list.find((b) => b.type === "moov")!;
  const rest = list.filter((b) => b !== moov);
  const index = file.slice(moov.at, moov.at + moov.size);
  const v = new DataView(index.buffer);
  for (let i = 0; i + 8 < index.length; i++) {
    if (String.fromCharCode(...index.subarray(i + 4, i + 8)) !== "stco") continue;
    const n = v.getUint32(i + 12);
    for (let k = 0; k < n; k++) v.setUint32(i + 16 + k * 4, v.getUint32(i + 16 + k * 4) - moov.size);
  }
  return joined([...rest.map((b) => file.subarray(b.at, b.at + b.size)), index]);
}

describe("remuxing a plain MP4 to fragments as it arrives", () => {
  it("makes an init segment with the codecs, then fragments holding every sample, from small windows", () => {
    const source = parse(tone);
    expect(source.isFragmented).toBe(false);
    const { mime, seconds, out, finished } = remuxAll(tone, 1000);
    expect(mime).toBe('audio/mp4; codecs="mp4a.40.2"');
    expect(seconds).toBeCloseTo(3, 0);
    expect(finished).toBe(true);
    expect(out.length).toBeGreaterThan(1);
    // What MSE gets: a fragmented MP4 with the same samples.
    const made = parse(joined(out));
    expect(made.isFragmented).toBe(true);
    expect(made.tracks[0]!.codec).toBe("mp4a.40.2");
    expect(made.tracks[0]!.nb_samples).toBe(source.tracks[0]!.nb_samples);
    expect(boxes(out[1]!).map((b) => b.type)).toEqual(["moof", "mdat"]);
  });

  it("reads the end first when the index is there, then goes back for the samples", () => {
    const moved = indexLast(tone);
    expect(boxes(moved).at(-1)!.type).toBe("moov");
    // Windows smaller than the file, but each takes in a whole box header (the page reads a megabyte at a time).
    const { mime, out, reads, finished } = remuxAll(moved, 4096);
    expect(mime).toBe('audio/mp4; codecs="mp4a.40.2"');
    expect(finished).toBe(true);
    // It jumped past the samples to the index, then came back for them.
    const moov = boxes(moved).at(-1)!;
    expect(reads.some((at) => at >= moov.at)).toBe(true);
    expect(reads.findIndex((at) => at >= moov.at)).toBeLessThan(reads.length - 1);
    expect(parse(joined(out)).tracks[0]!.nb_samples).toBe(parse(tone).tracks[0]!.nb_samples);
  });

  // MSE rejects an init segment missing a track its type names ("misses expected mp4a track"), so a video with sound
  // whose audio wasn't segmented never played on the guest page at all.
  it("keeps both the picture and the sound of a video, in the init segment and the fragments", () => {
    const source = parse(clip);
    expect(source.videoTracks.length).toBe(1);
    expect(source.audioTracks.length).toBe(1);
    const { mime, out, finished } = remuxAll(clip, 4096);
    expect(mime).toMatch(/^video\/mp4; codecs="avc1\.[^,]+,mp4a\.40\.2"$/);
    expect(finished).toBe(true);
    const made = parse(joined(out));
    expect(made.isFragmented).toBe(true);
    // Every sample of both tracks, whichever order the tracks come in.
    const samples = (m: Movie) => Object.fromEntries(m.tracks.map((t) => [t.codec.split(".")[0], t.nb_samples]));
    expect(Object.keys(samples(made)).sort()).toEqual(["avc1", "mp4a"]);
    expect(samples(made)).toEqual(samples(source));
  });

  it("says where in the file to read from to play from a later time", () => {
    const { remux } = remuxAll(tone, 1000);
    const mdat = boxes(tone).find((b) => b.type === "mdat")!;
    const at = remux.seek(2);
    expect(at).toBeGreaterThan(mdat.at);
    expect(at).toBeLessThan(mdat.at + mdat.size);
    expect(remux.seek(0)).toBeLessThan(at);
  });
});

describe("what streams and what's unlocked first", () => {
  const all = () => true;
  it("streams MP4, QuickTime and M4A by remuxing, MP3/AAC/WebM as they are, and nothing else", () => {
    for (const t of ["video/mp4", "video/quicktime", "audio/mp4", "audio/x-m4a"]) expect(streamPlan(t, all)).toEqual({ kind: "mp4" });
    expect(streamPlan("audio/mpeg", all)).toEqual({ kind: "direct", type: "audio/mpeg", seekable: true });
    expect(streamPlan("audio/aac", all)).toEqual({ kind: "direct", type: "audio/aac", seekable: true });
    expect(streamPlan("video/webm", all)).toEqual({ kind: "direct", type: "video/webm", seekable: false });
    for (const t of ["audio/ogg", "audio/wav", "audio/flac", "image/jpeg", "application/pdf"]) expect(streamPlan(t, all)).toBeNull();
  });

  it("unlocks first where the browser has no Media Source, or won't take the type", () => {
    expect(streamPlan("video/mp4", undefined)).toBeNull();
    expect(streamPlan("audio/mpeg", (t) => t !== "audio/mpeg")).toBeNull();
    expect(streamPlan("video/mp4", (t) => !t.startsWith("video/mp4"))).toBeNull();
  });
});

describe("a sealed range's Content-Range", () => {
  it("takes only whole-chunk answers in bounds", () => {
    expect(contentRange("bytes 65536-131071/200000")).toEqual({ from: 65536, to: 131071, size: 200000 });
    expect(contentRange("bytes 0-99/100")).toEqual({ from: 0, to: 99, size: 100 });
    // Not on a chunk boundary: the page couldn't know which chunk index it starts at.
    expect(contentRange("bytes 10-99/100")).toBeNull();
    expect(contentRange("bytes 0-100/100")).toBeNull();
    expect(contentRange(null)).toBeNull();
  });
});
