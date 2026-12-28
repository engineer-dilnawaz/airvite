import { createHash, timingSafeEqual } from "node:crypto";
import * as store from "../../../lib/store";

const safeEqual = (a: string, b: string) => {
  const x = createHash("sha256").update(String(a)).digest();
  const y = createHash("sha256").update(String(b)).digest();
  return timingSafeEqual(x, y);
};

type Group = Record<string, number>;

/** The owner's dashboard data. Needs `Authorization: Bearer <ADMIN_TOKEN>`. */
export async function GET(request: Request) {
  const headers = { "Cache-Control": "no-store" };
  const token = process.env.ADMIN_TOKEN;
  const given = String(request.headers.get("authorization") || "").replace(/^Bearer /, "");
  if (!token || !safeEqual(given, token)) return Response.json({ message: "Unauthorised" }, { status: 401, headers });
  if (!store.configured()) return Response.json({ configured: false }, { headers });

  try {
    const days = store.days(30);
    const [daily, sums, sets] = await Promise.all([
      store.run(days.map((d) => ["PFCOUNT", `act:${d}`])),
      store.run(days.flatMap((d) => ["installs", "guests", "messages", "files"].map((k) => ["GET", `sum:${d}:${k}`]))),
      store.run([["SMEMBERS", "set:os"], ["SMEMBERS", "set:v"], ["SMEMBERS", "set:c"]]),
    ]);
    const [oses, versions, countries] = sets as string[][];
    const platformKeys = ["ios", "android", "desktop", "other"];
    const platformSums = await store.run(days.flatMap((d) => platformKeys.map((k) => ["GET", `sum:${d}:p:${k}`])));
    const guestsByPlatform = Object.fromEntries(
      platformKeys.map((k, i) => [k, days.reduce((n, _, j) => n + Number(platformSums[j * platformKeys.length + i] || 0), 0)]),
    );
    const breakdown = async (prefix: string, names: string[]) => {
      const results = await store.run(names.map((n) => ["PFCOUNT", ...days.map((d) => `act:${d}:${prefix}:${n}`)]));
      return Object.fromEntries(names.map((n, i) => [n, results[i]] as [string, number]).sort((a, b) => b[1] - a[1]));
    };
    const [active7, active30, byOs, byVersion, byCountry, downloads, testActive7] = await Promise.all([
      store.run([["PFCOUNT", ...days.slice(0, 7).map((d) => `act:${d}`)]]).then((r) => r[0]),
      store.run([["PFCOUNT", ...days.map((d) => `act:${d}`)]]).then((r) => r[0]),
      breakdown("os", oses),
      breakdown("v", versions),
      breakdown("c", countries),
      store.downloads().catch(() => undefined),
      store.run([["PFCOUNT", ...days.slice(0, 7).map((d) => `act:test:${d}`)]]).then((r) => r[0]),
    ]);
    const series = days
      .map((day, i) => ({
        day,
        active: daily[i],
        installs: Number(sums[i * 4] || 0),
        guests: Number(sums[i * 4 + 1] || 0),
        messages: Number(sums[i * 4 + 2] || 0),
        files: Number(sums[i * 4 + 3] || 0),
      }))
      .reverse();
    // How the app ran, per version over these days: averages per install, and how many reached each peak band.
    const perfVersions: string[] = (await store.run([["SMEMBERS", "set:pv"]]))[0];
    const perfKeys = perfVersions.flatMap((v) => days.flatMap((d) => [`perf:${d}:${v}`, `perf:${d}:${v}:low`]));
    const perfHashes = await store.run(perfKeys.map((k) => ["HGETALL", k]));
    const perfByVersion: Record<string, Record<string, Group | Record<string, unknown>>> = {};
    perfKeys.forEach((key, i) => {
      const [, , v, low] = key.split(":");
      const flat: string[] = perfHashes[i] || [];
      const group = ((perfByVersion[v] ||= {})[low ? "lowRam" : "all"] ||= {}) as Group;
      for (let j = 0; j < flat.length; j += 2) group[flat[j]] = (group[flat[j]] || 0) + Number(flat[j + 1]);
    });
    for (const groups of Object.values(perfByVersion)) {
      for (const [name, g] of Object.entries(groups) as [string, Group][]) {
        if (!g.installs) {
          delete groups[name];
          continue;
        }
        const avg = (k: string, scale = 1) => Math.round(((g[k] || 0) / g.installs / scale) * 10) / 10;
        groups[name] = {
          installs: g.installs,
          memMedian: avg("memMedian"),
          memPeak: avg("memPeak"),
          serverPeak: avg("serverPeak"),
          windowPeak: avg("windowPeak"),
          cpuAvg: avg("cpuAvg", 10),
          cpuPeak: avg("cpuPeak"),
          windowHours: avg("windowMinutes", 60),
          hoursMeasured: avg("samples", 12),
          cacheMB: avg("cacheMB"),
          dataMB: avg("dataMB"),
          peakBands: { under300: g.band0 || 0, to600: g.band1 || 0, to1000: g.band2 || 0, over1000: g.band3 || 0 },
        };
      }
    }
    const [fbRaw, crRaw] = await store.run([["LRANGE", "fb:items", 0, 99], ["LRANGE", "cr:items", 0, 99]]);
    const parse = (list: string[]) =>
      list
        .map((raw) => {
          try {
            return JSON.parse(raw);
          } catch {
            return undefined;
          }
        })
        .filter(Boolean);
    const feedback = parse(fbRaw);
    const crashes = parse(crRaw);
    return Response.json(
      { configured: true, active7, active30, testActive7, series, byOs, byVersion, byCountry, guestsByPlatform, downloads, feedback, crashes, perfByVersion },
      { headers },
    );
  } catch (err) {
    return Response.json({ message: String((err as Error).message || err) }, { status: 500, headers });
  }
}
