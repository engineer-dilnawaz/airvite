// Downloads the issues sent from the Android app's Developer mode into docs/dev-reports/<date> <title>/ (git-ignored):
// issue.md, log.txt and the screenshots. Reads the dashboard's admin token from LANDROP_ADMIN_TOKEN or ~/.landrop-admin-token.
// Usage: node scripts/dev-reports.mjs [--base https://landdrop.vercel.app]
import { mkdir, readFile, writeFile, access } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

const base = process.argv.includes("--base") ? process.argv[process.argv.indexOf("--base") + 1] : "https://landdrop.vercel.app";
const token = (process.env.LANDROP_ADMIN_TOKEN || (await readFile(join(homedir(), ".landrop-admin-token"), "utf8").catch(() => ""))).trim();
if (!token) throw new Error("No admin token: set LANDROP_ADMIN_TOKEN or put it in ~/.landrop-admin-token");
const get = async (path) => {
  const res = await fetch(base + path, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`${path} answered ${res.status}`);
  return res.json();
};

const out = join(import.meta.dirname, "..", "docs", "dev-reports");
const { items } = await get("/api/devreport");
let fresh = 0;
for (const item of items) {
  const name = `${new Date(item.at).toISOString().slice(0, 16).replace(":", "")} ${item.title.replace(/[^\w .-]+/g, "").slice(0, 50)} ${item.id.slice(0, 8)}`;
  const dir = join(out, name);
  if (await access(dir).then(() => true, () => false)) continue;
  const full = await get(`/api/devreport?id=${item.id}`);
  await mkdir(dir, { recursive: true });
  const md = [
    `# ${full.title}`, "",
    `${new Date(full.at).toISOString()} · LANDrop ${full.version ?? "?"} · ${full.device ?? "?"} · Android ${full.android ?? "?"}`, "",
    ...full.points.map((p) => `- ${p}`), "",
    ...full.shots.map((_, i) => `![shot ${i + 1}](shot-${i + 1}.jpg)`),
  ].join("\n");
  await writeFile(join(dir, "issue.md"), md);
  await writeFile(join(dir, "log.txt"), full.log);
  for (const [i, shot] of full.shots.entries()) await writeFile(join(dir, `shot-${i + 1}.jpg`), Buffer.from(shot, "base64"));
  fresh++;
  console.log("new:", name);
}
console.log(`${items.length} issues on the site, ${fresh} new downloaded to ${out}`);
