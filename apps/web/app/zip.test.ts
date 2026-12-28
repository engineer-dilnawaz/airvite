import { describe, expect, it } from "vitest";
import { deflateRawSync } from "node:zlib";
import { readZip, unzipEntry, type ReadRange } from "./zip";

/** A zip as a zip tool writes one: local headers and data, then the central directory, then the end record. */
function makeZip(files: { name: string; text?: string; deflate?: boolean }[], comment = "") {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name);
    const raw = Buffer.from(f.text ?? "");
    const data = f.deflate ? deflateRawSync(raw) : raw;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(f.deflate ? 8 : 0, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    // A local extra field the central one doesn't have: the data starts after it, not where the central entry implies.
    local.writeUInt16LE(4, 28);
    parts.push(local, name, Buffer.from([0xfe, 0xca, 0, 0]), data);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(0x800, 8);
    entry.writeUInt16LE(f.deflate ? 8 : 0, 10);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(raw.length, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, name);
    offset += 30 + name.length + 4 + data.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(comment.length, 20);
  return new Uint8Array(Buffer.concat([...parts, dir, end, Buffer.from(comment)]));
}

/** Reads ranges from the bytes, counting how much was asked for: opening a zip must not fetch all of it. */
function reader(zip: Uint8Array) {
  const asked = { bytes: 0 };
  const read: ReadRange = async (start, end) => {
    asked.bytes += end - start + 1;
    return zip.slice(start, end + 1);
  };
  return { read, asked };
}

describe("reading a zip a piece at a time", () => {
  const files = [
    { name: "Trip/", text: "" },
    { name: "Trip/notes.txt", text: "Packed and ready ".repeat(200), deflate: true },
    { name: "Trip/plan.md", text: "# Day one" },
    { name: "Trip/фото.txt", text: "named in another alphabet" },
  ];

  it("lists files and folders, with their sizes, from the zip's end", async () => {
    const zip = makeZip(files, "a zip comment pushes the end record back");
    const entries = await readZip(reader(zip).read, zip.length);
    expect(entries.map((e) => [e.path, e.folder, e.size])).toEqual([
      ["Trip", true, 0],
      ["Trip/notes.txt", false, 3400],
      ["Trip/plan.md", false, 9],
      ["Trip/фото.txt", false, 25],
    ]);
    expect(entries[1]!.packed).toBeLessThan(entries[1]!.size);
  });

  it("unpacks one file, deflated or stored, past its local extra field, without reading the others", async () => {
    // Big stored files around it: opening one must not fetch them.
    const big = "x".repeat(200_000);
    const zip = makeZip([{ name: "a.bin", text: big }, ...files, { name: "z.bin", text: big }]);
    const { read, asked } = reader(zip);
    const entries = await readZip(read, zip.length);
    asked.bytes = 0;
    const notes = await unzipEntry(read, entries.find((e) => e.path === "Trip/notes.txt")!);
    expect(await notes.text()).toBe("Packed and ready ".repeat(200));
    expect(asked.bytes).toBeLessThan(1000);
    expect(await (await unzipEntry(read, entries.find((e) => e.path === "Trip/plan.md")!)).text()).toBe("# Day one");
  });

  it("streams a file's packed bytes when it can, so a file of gigabytes inside is never held whole to unpack", async () => {
    const zip = makeZip(files);
    const { read } = reader(zip);
    const entries = await readZip(read, zip.length);
    let whole = 0;
    const streamed: ReadRange = Object.assign(async (start: number, end: number) => {
      whole += end - start + 1;
      return zip.slice(start, end + 1);
    }, {
      // Handed over a few bytes at a time, as a network body comes.
      stream: async (start: number, end: number) =>
        new ReadableStream<Uint8Array<ArrayBuffer>>({
          start(out) {
            for (let at = start; at <= end; at += 7) out.enqueue(zip.slice(at, Math.min(end, at + 6) + 1));
            out.close();
          },
        }),
    });
    const notes = entries.find((e) => e.path === "Trip/notes.txt")!;
    expect(await (await unzipEntry(streamed, notes)).text()).toBe("Packed and ready ".repeat(200));
    // Only its 30-byte header is read whole; the packed bytes come through the stream.
    expect(whole).toBe(30);
  });

  it("says plainly when the file isn't a zip", async () => {
    const notZip = new TextEncoder().encode("just some text, not a zip at all");
    await expect(readZip(reader(notZip).read, notZip.length)).rejects.toThrow("isn't a zip");
  });
});
