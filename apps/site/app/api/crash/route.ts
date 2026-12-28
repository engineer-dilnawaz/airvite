import { randomUUID } from "node:crypto";
import * as store from "../../../lib/store";

const KINDS = new Set(["main", "renderer", "process", "storage"]);
const OS = new Set(["darwin", "win32", "linux"]);
const KEEP = 500; // newest crashes kept
const PER_INSTALL_PER_DAY = 20;
const PER_MINUTE = 30; // across everyone, a ceiling against floods

const text = (value: unknown, max: number) => (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : undefined);

/**
 * A crash the desktop app hit, sent on its own while Share Anonymous Usage Statistics is on: what failed,
 * where in the code, the LANDrop version, the computer's system and its random install id. No chats, files,
 * names or addresses; home-folder paths are cut down to "~" before sending.
 */
export async function POST(request: Request) {
  if (!store.configured()) return store.empty(503);
  const body = await store.bodyOf(request);
  const message = text(body.message, 500);
  if (!KINDS.has(body.kind) || !message) return store.empty(400);
  const install = typeof body.install === "string" && /^[0-9a-f-]{16,64}$/i.test(body.install) ? body.install : undefined;

  const now = Date.now();
  const day = new Date(now).toISOString().slice(0, 10);
  const minute = Math.floor(now / 60_000);
  try {
    const [perMinute, perInstall] = await store.run([
      ["INCR", `cr:rate:${minute}`],
      install ? ["INCR", `cr:inst:${day}:${install}`] : ["GET", "cr:none"],
    ]);
    await store.run([["EXPIRE", `cr:rate:${minute}`, 120], ...(install ? [["EXPIRE", `cr:inst:${day}:${install}`, 90_000]] : [])]);
    if (perMinute > PER_MINUTE || (install && perInstall > PER_INSTALL_PER_DAY)) return store.empty(429);

    const item = {
      id: randomUUID(),
      at: now,
      kind: body.kind,
      message,
      ...(text(body.stack, 4000) ? { stack: text(body.stack, 4000) } : {}),
      ...(text(body.reason, 60) ? { reason: text(body.reason, 60) } : {}),
      ...(typeof body.version === "string" && /^\d{1,3}\.\d{1,3}\.\d{1,5}(-beta\.\d{1,5})?$/.test(body.version) ? { version: body.version } : {}),
      ...(OS.has(body.os) ? { os: body.os } : {}),
      ...(text(body.system, 60) ? { system: text(body.system, 60) } : {}),
      ...(text(body.model, 40) ? { model: text(body.model, 40) } : {}),
      ...(Number.isFinite(body.uptime) ? { uptime: Math.max(0, Math.round(body.uptime)) } : {}),
      ...(install ? { install } : {}),
      // The user pressed Report: it's happening to them often enough to ask.
      ...(body.asked === true ? { asked: true } : {}),
      // From AirVite Test, the beta.
      ...(body.test === true ? { test: true } : {}),
    };
    await store.run([["LPUSH", "cr:items", JSON.stringify(item)], ["LTRIM", "cr:items", 0, KEEP - 1]]);
    return store.empty(204);
  } catch {
    return store.empty(500);
  }
}
