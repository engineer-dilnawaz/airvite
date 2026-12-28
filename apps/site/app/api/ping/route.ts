import * as store from "../../../lib/store";

const OS = new Set(["darwin", "win32", "linux"]);
const ARCH = new Set(["arm64", "x64"]);
const clamp = (n: unknown) => (typeof n === "number" && Number.isFinite(n) ? Math.max(0, Math.min(Math.trunc(n), 100_000)) : 0);
const YEAR = 400 * 86_400;
const PLATFORMS = ["ios", "android", "desktop", "other"];
/** Performance numbers summed per version and day (see apps/desktop/src/perf.ts); cpuAvg is kept in tenths. */
const PERF = ["samples", "memMedian", "memPeak", "serverPeak", "windowPeak", "cpuAvg", "cpuPeak", "windowMinutes", "cacheMB", "dataMB"];
/** Peak memory bands, in MB, to see how many installs reach the heavy end, not only the average. */
const PEAK_BANDS = [300, 600, 1000];
/** Computers with this much memory or less are where LANDrop must stay lightest; they're also counted apart. */
const LOW_RAM_GB = 8;

/** The perf block, with every number checked; undefined if it's missing or doesn't look like one. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function perfOf(body: Record<string, any>): Record<string, number> | undefined {
  const p = body.perf;
  if (!p || typeof p !== "object") return undefined;
  const out: Record<string, number> = {};
  for (const k of [...PERF, "ramGB"]) {
    if (!Number.isFinite(p[k]) || p[k] < 0) return undefined;
    out[k] = clamp(k === "cpuAvg" ? p[k] * 10 : p[k]);
  }
  return out.samples > 0 ? out : undefined;
}

/**
 * The anonymous usage ping from the desktop app. Only counts are stored: for each day, how many distinct installs
 * were active (overall, and by version, system and country) plus the day's totals for guests, messages and files.
 * The country comes from Vercel's request header; the address itself is never read or kept.
 */
export async function POST(request: Request) {
  if (!store.configured()) return store.empty(204);
  const body = await store.bodyOf(request);
  const id = typeof body.id === "string" && /^[0-9a-f-]{16,64}$/i.test(body.id) ? body.id : undefined;
  const version = typeof body.version === "string" && /^\d{1,3}\.\d{1,3}\.\d{1,5}(-beta\.\d{1,5})?$/.test(body.version) ? body.version : undefined;
  if (!id || !version || !OS.has(body.os) || !ARCH.has(body.arch)) return store.empty(400);
  const header = String(request.headers.get("x-vercel-ip-country"));
  const country = /^[A-Z]{2}$/.test(header) ? header : "ZZ";
  const day = new Date().toISOString().slice(0, 10);

  try {
    // AirVite Test, the beta, is only counted apart: everyone's numbers stay everyone's.
    if (body.test === true) {
      await store.run([["PFADD", `act:test:${day}`, id], ["EXPIRE", `act:test:${day}`, YEAR]]);
      return store.empty(204);
    }
    const key = (suffix = "") => `act:${day}${suffix}`;
    const [fresh] = await store.run([
      ["PFADD", key(), id],
      ["PFADD", key(`:os:${body.os}-${body.arch}`), id],
      ["PFADD", key(`:v:${version}`), id],
      ["PFADD", key(`:c:${country}`), id],
      ["SADD", "set:os", `${body.os}-${body.arch}`],
      ["SADD", "set:v", version],
      ["SADD", "set:c", country],
      ...[key(), key(`:os:${body.os}-${body.arch}`), key(`:v:${version}`), key(`:c:${country}`)].map((k) => ["EXPIRE", k, YEAR]),
    ]);
    // Count a day's totals once per install: PFADD answers 1 only the first time it sees an id that day.
    if (fresh === 1) {
      await store.run([
        ["INCR", `sum:${day}:installs`],
        ["INCRBY", `sum:${day}:guests`, clamp(body.guests)],
        ["INCRBY", `sum:${day}:messages`, clamp(body.messages)],
        ["INCRBY", `sum:${day}:files`, clamp(body.files)],
        ...PLATFORMS.map((k) => ["INCRBY", `sum:${day}:p:${k}`, clamp(body.platforms && body.platforms[k])]),
        ...["installs", "guests", "messages", "files", ...PLATFORMS.map((k) => `p:${k}`)].map((k) => ["EXPIRE", `sum:${day}:${k}`, YEAR]),
      ]);
    }
    // How the app ran, counted once per install and day (the first ping that day with enough samples).
    const perf = perfOf(body);
    if (perf) {
      const [first] = await store.run([["PFADD", `perfseen:${day}`, id], ["EXPIRE", `perfseen:${day}`, YEAR]]);
      if (first === 1) {
        const band = PEAK_BANDS.filter((b) => perf.memPeak >= b).length;
        const keys = [`perf:${day}:${version}`, ...(perf.ramGB <= LOW_RAM_GB ? [`perf:${day}:${version}:low`] : [])];
        await store.run([
          ["SADD", "set:pv", version],
          ...keys.flatMap((k) => [
            ["HINCRBY", k, "installs", 1],
            ["HINCRBY", k, `band${band}`, 1],
            ...PERF.map((f) => ["HINCRBY", k, f, perf[f]]),
            ["EXPIRE", k, YEAR],
          ]),
        ]);
      }
    }
    return store.empty(204);
  } catch {
    return store.empty(204);
  }
}
