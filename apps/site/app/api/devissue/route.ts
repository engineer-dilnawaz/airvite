import * as store from "../../../lib/store";

// Issues from the Android app's Developer mode, committed to LANDrop's repo on their own branch. The phones hold no
// token: this route does (DEV_ISSUES_TOKEN, a fine-grained token with Contents read and write on the repo).
const API = process.env.GITHUB_API || "https://api.github.com";
const REPO = process.env.DEV_ISSUES_REPO || "engineer-dilnawaz/airvite";
const BRANCH = "dev-issues";
const FOLDER = /^dev-issues\/[0-9]{4}-[0-9]{2}-[0-9]{2}-[0-9]{4}-[a-z0-9-]{0,40}-[0-9a-f]{6}$/;
const NAMES = /^(issue\.md|issue\.json|log\.txt|shot-[1-6]\.jpg|video-1\.mp4)$/;
const MAX_FILE = 1_200_000; // base64 characters
const MAX_VIDEO = 2_700_000; // base64 characters: the app shrinks a screen recording to 2 MB; requests stop at 4.5 MB
const PER_HOUR = 120; // uploads across everyone, a ceiling against floods
const NO_STORE = { "Cache-Control": "no-store" };
/** The list is read from GitHub at most once a minute; a saved issue reads it fresh. */
const LIST_KEY = "devissue:list";
const LIST_SECONDS = 60;

async function gh(method: string, path: string, body?: unknown, accept = "application/vnd.github+json") {
  return fetch(`${API}/repos/${REPO}${path}`, {
    method,
    headers: { Authorization: `Bearer ${process.env.DEV_ISSUES_TOKEN}`, Accept: accept, "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "landrop-dev-issues" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (r: Response): Promise<any> => (r.ok ? r.json() : Promise.reject(new Error(`GitHub answered ${r.status} for ${r.url}`)));

/**
 * Every issue.json on the branch in one GraphQL call. Read folder by folder over REST, each device's every look cost a
 * call per issue and ran the token out of GitHub's 5,000 calls an hour, refusing everything after with 403.
 */
async function readAll(): Promise<Record<string, unknown>[]> {
  const [owner, name] = REPO.split("/");
  const query = `query($owner: String!, $name: String!, $at: String!) { repository(owner: $owner, name: $name) { object(expression: $at) {
    ... on Tree { entries { name type object { ... on Tree { entries { name object { ... on Blob { text } } } } } } } } } }`;
  const r = await fetch(`${API}/graphql`, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.DEV_ISSUES_TOKEN}`, "User-Agent": "landrop-dev-issues" },
    body: JSON.stringify({ query, variables: { owner, name, at: `${BRANCH}:dev-issues` } }),
  });
  const body = await json(r);
  if (!body?.data && body?.errors) throw new Error(`GitHub answered ${body.errors[0]?.message ?? "an error"}`);
  type Entry = { name: string; type: string; object?: { entries?: { name: string; object?: { text?: string | null } }[] } };
  const entries: Entry[] = body?.data?.repository?.object?.entries ?? [];
  return entries.flatMap((e) => {
    const folder = `dev-issues/${e.name}`;
    const text = e.type === "tree" && FOLDER.test(folder) ? e.object?.entries?.find((f) => f.name === "issue.json")?.object?.text : undefined;
    try {
      const item = text ? JSON.parse(text) : undefined;
      return item && typeof item === "object" && item.id ? [{ folder, ...item }] : [];
    } catch {
      return [];
    }
  });
}

/** The branch's head commit, starting the branch from the default one the first time. */
async function head(): Promise<string> {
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
async function put(folder: string, files: Record<string, string>, message: string) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const parent = await head();
    const base = (await json(await gh("GET", `/git/commits/${parent}`))).tree.sha;
    const listing = await gh("GET", `/contents/${folder}?ref=${BRANCH}`);
    const old: string[] = listing.ok ? ((await listing.json()) as { name: string }[]).map((f) => f.name) : [];
    const tree: { path: string; mode: string; type: string; sha: string | null }[] = [];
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

const notSetUp = () => Response.json({ message: "Issue uploads aren't set up on the website yet" }, { status: 503, headers: NO_STORE });
const failed = (err: unknown) => Response.json({ message: String((err as Error).message || err) }, { status: 502, headers: NO_STORE });

/**
 * GET lists every issue (each folder's issue.json); GET ?file=<folder>/shot-1.jpg gives one screenshot,
 * ?file=<folder>/video-1.mp4 the screen recording. Only the dev-issues folder on the dev-issues branch is touched.
 */
export async function GET(request: Request) {
  if (!process.env.DEV_ISSUES_TOKEN) return notSetUp();
  try {
    const file = new URL(request.url).searchParams.get("file") ?? undefined;
    if (file) {
      const folder = file.slice(0, file.lastIndexOf("/"));
      const name = file.slice(folder.length + 1);
      if (!FOLDER.test(folder) || !/^(shot-[1-6]\.jpg|video-1\.mp4)$/.test(name)) return store.empty(400, NO_STORE);
      const r = await gh("GET", `/contents/${file}?ref=${BRANCH}`, undefined, "application/vnd.github.raw+json");
      if (!r.ok) return store.empty(r.status === 404 ? 404 : 502, NO_STORE);
      // Kept by Vercel's CDN too (s-maxage), so every device looking at a screenshot isn't another call to GitHub.
      return new Response(Buffer.from(await r.arrayBuffer()), {
        headers: { "Content-Type": name.endsWith(".mp4") ? "video/mp4" : "image/jpeg", "Cache-Control": "public, max-age=86400, s-maxage=86400, immutable" },
      });
    }
    const cached = store.configured() ? await store.run([["GET", LIST_KEY]]).then(([v]) => v as string | null).catch(() => null) : null;
    if (cached) return new Response(cached, { headers: { ...NO_STORE, "Content-Type": "application/json" } });
    const items = JSON.stringify({ items: await readAll() });
    if (store.configured()) await store.run([["SET", LIST_KEY, items, "EX", LIST_SECONDS]]).catch(() => {});
    return new Response(items, { headers: { ...NO_STORE, "Content-Type": "application/json" } });
  } catch (err) {
    return failed(err);
  }
}

/** POST { folder, message, files: { name: base64 } } saves an issue. */
export async function POST(request: Request) {
  if (!process.env.DEV_ISSUES_TOKEN) return notSetUp();
  try {
    const body = await store.bodyOf(request);
    const files: Record<string, string> = body.files && typeof body.files === "object" ? body.files : {};
    const names = Object.keys(files);
    // Says what's wrong, so a phone's Try again shows why it keeps being refused (a log too big, say).
    const tooBig = names.find((n) => typeof files[n] === "string" && files[n].length > (n === "video-1.mp4" ? MAX_VIDEO : MAX_FILE));
    const wrong =
      typeof body.folder !== "string" || !FOLDER.test(body.folder) ? "its folder name"
      : !names.includes("issue.md") || !names.includes("issue.json") || names.length > 10 ? "its files"
      : tooBig ? `${tooBig} is too big`
      : names.find((n) => !NAMES.test(n) || typeof files[n] !== "string" || !/^[A-Za-z0-9+/=]*$/.test(files[n]));
    if (wrong) return Response.json({ message: `That issue doesn't look right: ${wrong}` }, { status: 400, headers: NO_STORE });
    if (store.configured()) {
      const hour = Math.floor(Date.now() / 3_600_000);
      const [count] = await store.run([["INCR", `devissue:${hour}`]]);
      await store.run([["EXPIRE", `devissue:${hour}`, 7200]]);
      if (count > PER_HOUR) return Response.json({ message: "Too many issues this hour. They'll go later." }, { status: 429, headers: NO_STORE });
    }
    const message = typeof body.message === "string" ? body.message.slice(0, 200) : `Issue ${body.folder}`;
    await put(body.folder, files, message);
    if (store.configured()) await store.run([["DEL", LIST_KEY]]).catch(() => {});
    return Response.json({ folder: body.folder }, { headers: NO_STORE });
  } catch (err) {
    return failed(err);
  }
}
