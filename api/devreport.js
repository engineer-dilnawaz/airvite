const crypto = require("node:crypto");
const store = require("./_store");

const KEEP = 200; // newest issues kept
const DAYS = 60; // and for this long
const PER_MINUTE = 30;
const PER_DAY = 300;
const MAX_SHOTS = 6;
const MAX_SHOT = 1_000_000; // base64 characters, about 750 KB of JPEG
const MAX_LOG = 600_000;

const text = (value, max) => (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : undefined);
const safeEqual = (a, b) => {
  const x = crypto.createHash("sha256").update(String(a)).digest();
  const y = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
};

/**
 * Issues written in the Android app's Developer mode, sent when its tester taps Send: a title, points, screenshots
 * and the app's own log from when it was written. Only the owner reads them back (GET with the dashboard's
 * `Authorization: Bearer <ADMIN_TOKEN>`). Each value is stored on its own, so no request to the store is large.
 */
module.exports = async function handler(request, response) {
  response.setHeader("Cache-Control", "no-store");
  if (!store.configured) return response.status(503).end();
  if (request.method === "GET") return read(request, response);
  if (request.method !== "POST") return response.status(405).end();

  const body = request.body && typeof request.body === "object" ? request.body : {};
  const title = text(body.title, 120);
  const points = Array.isArray(body.points) ? body.points.map((p) => text(p, 500)).filter(Boolean).slice(0, 40) : [];
  const shots = Array.isArray(body.shots) ? body.shots.filter((s) => typeof s === "string" && s.length <= MAX_SHOT && /^[A-Za-z0-9+/=]+$/.test(s)).slice(0, MAX_SHOTS) : [];
  const log = typeof body.log === "string" ? body.log.slice(-MAX_LOG) : "";
  if (!title) return response.status(400).end();

  const now = Date.now();
  const minute = Math.floor(now / 60_000);
  const day = new Date(now).toISOString().slice(0, 10);
  try {
    const [perMinute, perDay] = await store.run([["INCR", `dev:rate:${minute}`], ["INCR", `dev:day:${day}`]]);
    await store.run([["EXPIRE", `dev:rate:${minute}`, 120], ["EXPIRE", `dev:day:${day}`, 90_000]]);
    if (perMinute > PER_MINUTE || perDay > PER_DAY) return response.status(429).end();

    const id = crypto.randomUUID();
    const ttl = DAYS * 86_400;
    const item = {
      id,
      at: Number.isFinite(body.at) ? body.at : now,
      received: now,
      title,
      points,
      shots: shots.length,
      logChars: log.length,
      ...(typeof body.version === "string" && /^\d{1,3}\.\d{1,3}\.\d{1,5}$/.test(body.version) ? { version: body.version } : {}),
      ...(text(body.device, 60) ? { device: text(body.device, 60) } : {}),
      ...(text(body.android, 20) ? { android: text(body.android, 20) } : {}),
    };
    for (let i = 0; i < shots.length; i++) await store.run([["SET", `dev:${id}:shot:${i}`, shots[i], "EX", ttl]]);
    if (log) await store.run([["SET", `dev:${id}:log`, log, "EX", ttl]]);
    await store.run([["SET", `dev:${id}`, JSON.stringify(item), "EX", ttl], ["LPUSH", "dev:items", id], ["LTRIM", "dev:items", 0, KEEP - 1]]);
    return response.status(204).end();
  } catch {
    return response.status(500).end();
  }
};

/** The list of issues, newest first, or one issue with its log and screenshots (`?id=`). */
async function read(request, response) {
  const token = process.env.ADMIN_TOKEN;
  const given = String(request.headers.authorization || "").replace(/^Bearer /, "");
  if (!token || !safeEqual(given, token)) return response.status(401).end();
  try {
    const id = typeof request.query.id === "string" && /^[0-9a-f-]{36}$/.test(request.query.id) ? request.query.id : undefined;
    if (id) {
      const [raw, log] = await store.run([["GET", `dev:${id}`], ["GET", `dev:${id}:log`]]);
      if (!raw) return response.status(404).end();
      const item = JSON.parse(raw);
      const shots = await store.run(Array.from({ length: item.shots }, (_, i) => ["GET", `dev:${id}:shot:${i}`]));
      return response.status(200).json({ ...item, log: log || "", shots: shots.filter(Boolean) });
    }
    const [ids] = await store.run([["LRANGE", "dev:items", 0, KEEP - 1]]);
    const raws = await store.run(ids.map((i) => ["GET", `dev:${i}`]));
    return response.status(200).json({ items: raws.filter(Boolean).map((r) => JSON.parse(r)) });
  } catch (err) {
    return response.status(500).json({ message: String(err.message || err) });
  }
}
