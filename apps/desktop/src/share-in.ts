import { randomUUID } from "node:crypto";
import { statSync } from "node:fs";
import { basename } from "node:path";
import { pathToFileURL } from "node:url";
import { net, protocol } from "electron";

/**
 * Files sent to AirVite from Finder's Open With or Windows' Send to. The chat window takes them and fetches each one
 * from this scheme, so even a big file streams from disk rather than crossing over in one piece.
 */
const SCHEME = "airvite-share";

/** A file handed to AirVite, waiting for the chat window to take it. */
export interface SharedFile {
  url: string;
  name: string;
  size: number;
  /** Where it is on this computer: a share link made of it reads it from there (never copied). The chat window only. */
  path: string;
}

/** Waiting for the chat window. */
const waiting: SharedFile[] = [];
/** Paths the chat window may fetch, by the id in their url; only files someone sent to AirVite are ever here. */
const offered = new Map<string, string>();

/** Must run before the app is ready: lets the chat window fetch from the scheme. */
export function registerShareScheme() {
  protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { supportFetchAPI: true, corsEnabled: true, stream: true } }]);
}

/** Serves the files offered, once the app is ready. */
export function serveShared() {
  protocol.handle(SCHEME, async (request) => {
    const path = offered.get(new URL(request.url).hostname);
    if (!path) return new Response(null, { status: 404 });
    try {
      const file = await net.fetch(pathToFileURL(path).toString());
      return new Response(file.body, { headers: { "content-type": file.headers.get("content-type") ?? "application/octet-stream", "access-control-allow-origin": "*" } });
    } catch {
      return new Response(null, { status: 404 });
    }
  });
}

/** Adds what was sent to AirVite; folders and paths that aren't files are left out. Whether any file was added. */
export function shareIn(paths: string[]): boolean {
  let added = false;
  for (const path of paths) {
    try {
      const info = statSync(path);
      if (!info.isFile()) continue;
      const id = randomUUID();
      offered.set(id, path);
      waiting.push({ url: `${SCHEME}://${id}`, name: basename(path), size: info.size, path });
      added = true;
    } catch {
      // Gone, or not a path at all (one of Electron's own arguments).
    }
  }
  return added;
}

/** What's waiting, handed over once. */
export function takeShared(): SharedFile[] {
  return waiting.splice(0);
}

export const hasShared = () => waiting.length > 0;
