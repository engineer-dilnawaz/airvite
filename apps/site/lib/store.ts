// Tiny Redis client for Upstash's REST API, so these routes need no packages. It only counts: no log of
// pings is kept, and the install id goes into a HyperLogLog, which keeps a count and cannot give the ids back.
const url = () => process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const token = () => process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;

export const configured = () => Boolean(url() && token());

type Command = (string | number)[];

/** Runs commands in one round trip. Returns each command's result, in order. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function run(commands: Command[]): Promise<any[]> {
  // Nothing to ask (for example no countries recorded yet): Redis refuses an empty batch, so skip the trip.
  if (commands.length === 0) return [];
  const response = await fetch(`${url()}/pipeline`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token()}`, "Content-Type": "application/json" },
    body: JSON.stringify(commands),
  });
  if (!response.ok) throw new Error(`Store answered ${response.status}`);
  return ((await response.json()) as { result?: unknown; error?: string }[]).map((entry) => {
    if (entry.error) throw new Error(entry.error);
    return entry.result;
  });
}

/** The last `n` days as YYYY-MM-DD (UTC), newest first. */
export function days(n: number, from = new Date()): string[] {
  return Array.from({ length: n }, (_, i) => new Date(from.getTime() - i * 86_400_000).toISOString().slice(0, 10));
}

const REPO = "engineer-dilnawaz/airvite";

/** Installer downloads from GitHub's release counts: { total, byAsset, byRelease }. Cached by the caller. */
export async function downloads() {
  const headers: Record<string, string> = { Accept: "application/vnd.github+json", "User-Agent": "landrop-stats" };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const response = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=100`, { headers });
  if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
  const byAsset: Record<string, number> = {};
  const byRelease: Record<string, number> = {};
  let total = 0;
  type Release = { prerelease: boolean; tag_name: string; assets: { name: string; download_count: number }[] };
  for (const release of (await response.json()) as Release[]) {
    // Betas (AirVite Test) aren't downloads of AirVite.
    if (release.prerelease) continue;
    for (const asset of release.assets) {
      if (!/\.(dmg|exe)$/.test(asset.name)) continue;
      total += asset.download_count;
      byAsset[asset.name] = (byAsset[asset.name] || 0) + asset.download_count;
      byRelease[release.tag_name] = (byRelease[release.tag_name] || 0) + asset.download_count;
    }
  }
  return { total, byAsset, byRelease };
}

/** The JSON body as an object, or {} when it's missing or isn't one (as Vercel's Node functions gave it). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function bodyOf(request: Request): Promise<Record<string, any>> {
  try {
    const body = await request.json();
    return body && typeof body === "object" ? body : {};
  } catch {
    return {};
  }
}

/** An empty answer with this status. */
export const empty = (status: number, headers?: HeadersInit) => new Response(null, { status, headers });
