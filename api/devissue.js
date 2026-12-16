const store = require("./_store");

// Issues from the Android app's Developer mode, committed to LANDrop's repo on their own branch. The phones hold no
// token: this function does (DEV_ISSUES_TOKEN, a fine-grained token with Contents read and write on the repo).
const API = process.env.GITHUB_API || "https://api.github.com";
const REPO = process.env.DEV_ISSUES_REPO || "engineer-dilnawaz/landrop";
const BRANCH = "dev-issues";
const FOLDER = /^dev-issues\/[0-9]{4}-[0-9]{2}-[0-9]{2}-[0-9]{4}-[a-z0-9-]{0,40}-[0-9a-f]{6}$/;
const NAMES = /^(issue\.md|issue\.json|log\.txt|shot-[1-6]\.jpg|video-1\.mp4)$/;
const MAX_FILE = 1_200_000; // base64 characters
const MAX_VIDEO = 2_700_000; // base64 characters: the app shrinks a screen recording to 2 MB; requests stop at 4.5 MB
const PER_HOUR = 120; // uploads across everyone, a ceiling against floods

async function gh(method, path, body, accept = "application/vnd.github+json") {
  const response = await fetch(`${API}/repos/${REPO}${path}`, {
    method,
    headers: { Authorization: `Bearer ${process.env.DEV_ISSUES_TOKEN}`, Accept: accept, "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "landrop-dev-issues" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return response;
}
const json = async (r) => (r.ok ? r.json() : Promise.reject(new Error(`GitHub answered ${r.status} for ${r.url}`)));

/** The branch's head commit, starting the branch from the default one the first time. */
async function head() {
  const ref = await gh("GET", `/git/ref/heads/${BRANCH}`);
  if (ref.ok) return (await ref.json()).object.sha;
  if (ref.status !== 404) throw new Error(`GitHub answered ${ref.status}`);
  const repo = await json(await gh("GET", ""));
  const from = await json(await gh("GET", `/git/ref/heads/${repo.default_branch}`));
  const made = await gh("POST", "/git/refs", { ref: `refs/heads/${BRANCH}`, sha: from.object.sha });
  if (made.ok) return (await made.json()).object.sha;
  return (await json(await gh("GET", `/git/ref/heads/${BRANCH}`))).object.sha;
}

/** Writes the folder as one commit: these files added or replaced, any other file in it removed. */
async function put(folder, files, message) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const parent = await head();
    const base = (await json(await gh("GET", `/git/commits/${parent}`))).tree.sha;
    const listing = await gh("GET", `/contents/${folder}?ref=${BRANCH}`);
    const old = listing.ok ? (await listing.json()).map((f) => f.name) : [];
    const tree = [];
    for (const [name, content] of Object.entries(files)) {
      const blob = await json(await gh("POST", "/git/blobs", { content, encoding: "base64" }));
      tree.push({ path: `${folder}/${name}`, mode: "100644", type: "blob", sha: blob.sha });
    }
    for (const name of old) if (!(name in files)) tree.push({ path: `${folder}/${name}`, mode: "100644", type: "blob", sha: null });
    const made = await json(await gh("POST", "/git/trees", { base_tree: base, tree }));
    const commit = await json(await gh("POST", "/git/commits", { message, tree: made.sha, parents: [parent] }));
    const moved = await gh("PATCH", `/git/refs/heads/${BRANCH}`, { sha: commit.sha });
    if (moved.ok) return;
    if (moved.status !== 422) throw new Error(`GitHub answered ${moved.status}`);
  }
  throw new Error("The branch kept moving");
}

/**
 * POST { folder, message, files: { name: base64 } } saves an issue. GET lists every issue (each folder's issue.json);
 * GET ?file=<folder>/shot-1.jpg gives one screenshot, ?file=<folder>/video-1.mp4 the screen recording. Only the dev-issues folder on the dev-issues branch is touched.
 */
module.exports = async function handler(request, response) {
  response.setHeader("Cache-Control", "no-store");
  if (!process.env.DEV_ISSUES_TOKEN) return response.status(503).json({ message: "Issue uploads aren't set up on the website yet" });
  try {
    if (request.method === "GET") {
      const file = typeof request.query.file === "string" ? request.query.file : undefined;
      if (file) {
        const folder = file.slice(0, file.lastIndexOf("/"));
        const name = file.slice(folder.length + 1);
        if (!FOLDER.test(folder) || !/^(shot-[1-6]\.jpg|video-1\.mp4)$/.test(name)) return response.status(400).end();
        const r = await gh("GET", `/contents/${file}?ref=${BRANCH}`, undefined, "application/vnd.github.raw+json");
        if (!r.ok) return response.status(r.status === 404 ? 404 : 502).end();
        response.setHeader("Content-Type", name.endsWith(".mp4") ? "video/mp4" : "image/jpeg");
        response.setHeader("Cache-Control", "public, max-age=86400, immutable");
        return response.status(200).end(Buffer.from(await r.arrayBuffer()));
      }
      const list = await gh("GET", `/contents/dev-issues?ref=${BRANCH}`);
      if (list.status === 404) return response.status(200).json({ items: [] });
      const folders = (await json(list)).filter((f) => f.type === "dir" && FOLDER.test(f.path)).map((f) => f.path);
      const items = await Promise.all(
        folders.map(async (folder) => {
          const r = await gh("GET", `/contents/${folder}/issue.json?ref=${BRANCH}`, undefined, "application/vnd.github.raw+json");
          return r.ok ? { folder, ...(await r.json().catch(() => ({}))) } : undefined;
        }),
      );
      return response.status(200).json({ items: items.filter((i) => i && i.id) });
    }
    if (request.method !== "POST") return response.status(405).end();

    const body = request.body && typeof request.body === "object" ? request.body : {};
    const files = body.files && typeof body.files === "object" ? body.files : {};
    const names = Object.keys(files);
    const ok =
      typeof body.folder === "string" && FOLDER.test(body.folder) &&
      names.includes("issue.md") && names.includes("issue.json") && names.length <= 10 &&
      names.every((n) => NAMES.test(n) && typeof files[n] === "string" && files[n].length <= (n === "video-1.mp4" ? MAX_VIDEO : MAX_FILE) && /^[A-Za-z0-9+/=]*$/.test(files[n]));
    if (!ok) return response.status(400).json({ message: "That issue doesn't look right" });
    if (store.configured) {
      const hour = Math.floor(Date.now() / 3_600_000);
      const [count] = await store.run([["INCR", `devissue:${hour}`]]);
      await store.run([["EXPIRE", `devissue:${hour}`, 7200]]);
      if (count > PER_HOUR) return response.status(429).json({ message: "Too many issues this hour. They'll go later." });
    }
    const message = typeof body.message === "string" ? body.message.slice(0, 200) : `Issue ${body.folder}`;
    await put(body.folder, files, message);
    return response.status(200).json({ folder: body.folder });
  } catch (err) {
    return response.status(502).json({ message: String(err.message || err) });
  }
};
