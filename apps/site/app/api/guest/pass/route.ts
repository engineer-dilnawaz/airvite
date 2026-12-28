import { SECRET_COOKIE, SECRET_MAX_AGE, isTag, newSecret, passFor, secretOf } from "@/lib/guest-pass";

/**
 * GET ?t=<hostTag> → {pass}: this browser's guest pass for that host (lib/guest-pass.ts). The browser's secret is made
 * on its first join and kept in an HttpOnly, Secure, SameSite=Lax cookie, set again each time so it lasts as long as
 * the browser keeps joining. Nothing is stored here; the pass goes only in this answer's body (never in a URL or log).
 */
export async function GET(request: Request) {
  const tag = new URL(request.url).searchParams.get("t");
  const headers = new Headers({ "Cache-Control": "no-store" });
  if (!isTag(tag)) return Response.json({ message: "Bad host" }, { status: 400, headers });
  const secret = secretOf(request.headers.get("cookie")) ?? newSecret();
  headers.append("Set-Cookie", `${SECRET_COOKIE}=${secret}; Path=/api/guest; Max-Age=${SECRET_MAX_AGE}; HttpOnly; Secure; SameSite=Lax`);
  return Response.json({ pass: passFor(secret, tag) }, { headers });
}
