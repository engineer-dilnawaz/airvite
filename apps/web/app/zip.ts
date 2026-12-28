/**
 * Reads a zip a piece at a time: its list of contents from the end of the file, then one file inside when it's
 * opened, each fetched as a byte range, so a big zip on the laptop opens without downloading it. The browser's own
 * DecompressionStream unpacks, off the page's thread; the list is read in slices so a zip of thousands never freezes.
 */

/** One entry in a zip: a file, or a folder it names. */
export interface ZipEntry {
  path: string;
  folder: boolean;
  /** Unpacked and packed size, in bytes. */
  size: number;
  packed: number;
  /** 0 stored, 8 deflated; others can't be opened here. */
  method: number;
  encrypted: boolean;
  /** Where its local header starts in the zip. */
  offset: number;
}

/**
 * Bytes `start` to `end` (inclusive) of the zip; with `stream`, the same as they arrive, so a big file inside is unpacked
 * without ever holding it whole.
 */
export type ReadRange = ((start: number, end: number) => Promise<Uint8Array>) & { stream?: (start: number, end: number) => Promise<ReadableStream<Uint8Array<ArrayBuffer>>> };

/** A zip's bytes by Range requests; a server or blob URL that sends the whole file instead is cut to the part asked for. */
export function rangeReader(src: string): ReadRange {
  const get = async (start: number, end: number) => {
    const res = await fetch(src, { headers: { range: `bytes=${start}-${end}` } });
    if (!res.ok) throw new Error(res.status === 410 || res.status === 503 ? "The sender is offline." : `Couldn't read the zip (${res.status}).`);
    return res;
  };
  const read: ReadRange = async (start, end) => {
    const res = await get(start, end);
    const bytes = new Uint8Array(await res.arrayBuffer());
    return res.status === 206 ? bytes : bytes.subarray(start, end + 1);
  };
  read.stream = async (start, end) => {
    const res = await get(start, end);
    if (!res.body) throw new Error("Couldn't read the zip.");
    return res.status === 206 ? res.body : res.body.pipeThrough(cut(start, end));
  };
  return read;
}

/** Only bytes `start` to `end` of a stream that sends the whole file, passed on as they come. */
function cut(start: number, end: number): TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>> {
  let at = 0;
  return new TransformStream({
    transform(chunk, out) {
      const from = Math.max(0, start - at);
      const to = Math.min(chunk.length, end + 1 - at);
      at += chunk.length;
      if (to > from) out.enqueue(chunk.subarray(from, to));
      if (at > end) out.terminate();
    },
  });
}

const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const u64 = (v: DataView, at: number) => Number(v.getBigUint64(at, true));
const LOTS = 0xffffffff;
/** Central directory entries read before the page gets a turn. */
const SLICE = 2000;

/** Everything a zip lists, in its order. `size` is the zip's own length. */
export async function readZip(read: ReadRange, size: number): Promise<ZipEntry[]> {
  // The end record is in the last 22 bytes, or up to 64 KB earlier when the zip has a comment.
  const tailStart = Math.max(0, size - 22 - 0xffff);
  const tail = await read(tailStart, size - 1);
  const t = view(tail);
  let end = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (t.getUint32(i, true) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error("This isn't a zip AirVite can read.");
  let count = t.getUint16(end + 10, true);
  let dirSize = t.getUint32(end + 12, true);
  let dirOffset = t.getUint32(end + 16, true);
  // Zip64: a big zip keeps the real numbers in a second end record, found through the locator just before this one.
  if (count === 0xffff || dirSize === LOTS || dirOffset === LOTS) {
    const at = end - 20;
    if (at < 0 || t.getUint32(at, true) !== 0x07064b50) throw new Error("This isn't a zip AirVite can read.");
    const z64 = u64(t, at + 8);
    const record = view(await read(z64, z64 + 55));
    if (record.getUint32(0, true) !== 0x06064b50) throw new Error("This isn't a zip AirVite can read.");
    count = u64(record, 32);
    dirSize = u64(record, 40);
    dirOffset = u64(record, 48);
  }
  if (!dirSize) return [];
  const dir = await read(dirOffset, dirOffset + dirSize - 1);
  const d = view(dir);
  const utf8 = new TextDecoder();
  const entries: ZipEntry[] = [];
  let p = 0;
  while (p + 46 <= dir.length && d.getUint32(p, true) === 0x02014b50 && entries.length < count) {
    const flags = d.getUint16(p + 8, true);
    const method = d.getUint16(p + 10, true);
    let packed = d.getUint32(p + 20, true);
    let unpacked = d.getUint32(p + 24, true);
    const nameLength = d.getUint16(p + 28, true);
    const extraLength = d.getUint16(p + 30, true);
    const commentLength = d.getUint16(p + 32, true);
    let offset = d.getUint32(p + 42, true);
    const name = utf8.decode(dir.subarray(p + 46, p + 46 + nameLength));
    // Zip64 sizes and offset, in that order, for each that didn't fit.
    for (let x = p + 46 + nameLength; x + 4 <= p + 46 + nameLength + extraLength; ) {
      const id = d.getUint16(x, true);
      const length = d.getUint16(x + 2, true);
      if (id === 1) {
        let at = x + 4;
        if (unpacked === LOTS) {
          unpacked = u64(d, at);
          at += 8;
        }
        if (packed === LOTS) {
          packed = u64(d, at);
          at += 8;
        }
        if (offset === LOTS) offset = u64(d, at);
      }
      x += 4 + length;
    }
    entries.push({ path: name.replace(/\/+$/, ""), folder: name.endsWith("/"), size: unpacked, packed, method, encrypted: (flags & 1) === 1, offset });
    p += 46 + nameLength + extraLength + commentLength;
    if (entries.length % SLICE === 0) await new Promise((r) => setTimeout(r));
  }
  return entries;
}

/** One file from inside the zip, unpacked; streamed when the reader can, so its size doesn't matter. */
export async function unzipEntry(read: ReadRange, entry: ZipEntry, type = ""): Promise<Blob> {
  if (entry.encrypted) throw new Error("It has a password.");
  if (entry.method !== 0 && entry.method !== 8) throw new Error("It's packed in a way AirVite can't open.");
  const header = view(await read(entry.offset, entry.offset + 29));
  if (header.getUint32(0, true) !== 0x04034b50) throw new Error("The zip is damaged.");
  const start = entry.offset + 30 + header.getUint16(26, true) + header.getUint16(28, true);
  if (!entry.packed) return new Blob([], { type });
  const last = start + entry.packed - 1;
  const bytes = read.stream ? await read.stream(start, last) : new Blob([(await read(start, last)) as BlobPart]).stream();
  return new Response(entry.method === 0 ? bytes : bytes.pipeThrough(new DecompressionStream("deflate-raw")), { headers: { "content-type": type } }).blob();
}
