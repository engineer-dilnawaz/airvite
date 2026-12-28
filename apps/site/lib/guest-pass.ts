// This browser's guest pass for a host (the server side of guest-hop.ts): worked out from a random secret kept in an
// HttpOnly cookie on this site; nothing else is kept anywhere.

import { createHmac, randomBytes } from "node:crypto";
import { TAG } from "./guest-hop";

const SECRET = /^[A-Za-z0-9_-]{43}$/;

/** The cookie holding this browser's guest secret: 32 random bytes, base64url, made once and kept as long as browsers allow. */
export const SECRET_COOKIE = "av_guest";
/** 400 days, the longest Chrome keeps a cookie; set again on every join, so it lasts while the browser keeps joining. */
export const SECRET_MAX_AGE = 400 * 24 * 60 * 60;
/** This browser's secret from its cookie, when it's one of ours. */
export function secretOf(cookieHeader: string | null): string | undefined {
  for (const part of (cookieHeader ?? "").split(/;\s*/)) {
    const [name, value] = [part.slice(0, part.indexOf("=")), part.slice(part.indexOf("=") + 1)];
    if (name === SECRET_COOKIE && SECRET.test(value)) return value;
  }
  return undefined;
}

export const newSecret = () => randomBytes(32).toString("base64url");

/**
 * This browser's pass for one host: HMAC-SHA256 keyed with the browser's secret over the host's tag. The same browser
 * gets the same pass for a host every time and a different one for each host; nothing is kept here, and without the
 * secret (an HttpOnly cookie only this site reads) no one can work it out.
 */
export function passFor(secret: string, tag: string): string {
  if (!SECRET.test(secret) || !TAG.test(tag)) throw new Error("Bad secret or tag");
  return createHmac("sha256", Buffer.from(secret, "base64url")).update(`airvite-guest-pass/1 ${tag}`).digest("base64url");
}

export const isTag = (t: string | null): t is string => !!t && TAG.test(t);
