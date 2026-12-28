/** Reads a CSV or TSV file into a table off the page's thread: a megabyte of rows takes a moment, and the page must never freeze. */
import { readTable } from "./table";

self.onmessage = ({ data }: MessageEvent<{ bytes: ArrayBuffer; sep: string; cut: boolean }>) => {
  try {
    self.postMessage({ table: readTable(new Uint8Array(data.bytes), data.sep, data.cut) });
  } catch {
    self.postMessage({ failed: true });
  }
};
