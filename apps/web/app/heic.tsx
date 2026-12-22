"use client";

import { useEffect, useState, type ImgHTMLAttributes } from "react";
import type { HeicReply, HeicRequest } from "./heic.worker";

/** A HEIC or HEIF photo, by its type or name: Chromium can't draw these, so they're shown as a JPEG made here. */
export const isHeic = (type?: string, name?: string) => /^image\/hei[cf]/i.test(type ?? "") || /\.hei[cf]$/i.test(name ?? "");

/** The long side of what's shown: sharp full screen, and one size serves the tiles and the viewer alike. */
const SIDE = 2048;
/** JPEGs kept to show again, newest last; the oldest is let go past this many. */
const KEEP = 40;

let worker: Worker | undefined;
let nextId = 0;
const waiting = new Map<number, { resolve: (jpeg: Blob) => void; reject: (error: Error) => void }>();

function inWorker(bytes: ArrayBuffer): Promise<Blob> {
  if (!worker) {
    worker = new Worker(new URL("./heic.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (event: MessageEvent<HeicReply>) => {
      const job = waiting.get(event.data.id);
      waiting.delete(event.data.id);
      if (event.data.jpeg) job?.resolve(event.data.jpeg);
      else job?.reject(new Error(event.data.error ?? "Couldn't read the photo"));
    };
  }
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    worker!.postMessage({ id, bytes, side: SIDE } satisfies HeicRequest, [bytes]);
  });
}

/**
 * A HEIC photo's bytes as a JPEG: in the app on the host computer, by the computer itself (macOS reads HEIC); in a
 * browser, or if that can't, in a worker, so the page never waits on it.
 */
export async function heicToJpeg(bytes: ArrayBuffer): Promise<Blob> {
  const native = typeof window === "undefined" ? undefined : window.landrop?.picture?.jpeg;
  if (native) {
    const jpeg = await native(new Uint8Array(bytes), SIDE).catch(() => undefined);
    if (jpeg?.length) return new Blob([jpeg as Uint8Array<ArrayBuffer>], { type: "image/jpeg" });
  }
  return inWorker(bytes);
}

/** Made already, or being made, by where the photo is: a picked file's or the host's address. */
const made = new Map<string, Promise<string>>();

/** A HEIC photo at `src` as the address of a JPEG of it, made once and kept for a while. */
export function heicJpeg(src: string): Promise<string> {
  const known = made.get(src);
  if (known) {
    made.delete(src);
    made.set(src, known);
    return known;
  }
  const work = fetch(src)
    .then((r) => {
      if (!r.ok) throw new Error(`Couldn't read the photo (${r.status})`);
      return r.arrayBuffer();
    })
    .then(heicToJpeg)
    .then((jpeg) => URL.createObjectURL(jpeg));
  made.set(src, work);
  // A failure isn't kept: the next look tries again.
  work.catch(() => made.get(src) === work && made.delete(src));
  for (const [old, url] of made) {
    if (made.size <= KEEP) break;
    made.delete(old);
    void url.then(URL.revokeObjectURL, () => {});
  }
  return work;
}

/** `src` as it can be drawn: unchanged unless it's HEIC, which shows once its JPEG is made (nothing until then). */
export function useHeicSrc(src: string | undefined, heic: boolean): { src?: string; failed: boolean } {
  const [shown, setShown] = useState<{ from: string; src?: string; failed: boolean }>();
  useEffect(() => {
    if (!heic || !src) return;
    let live = true;
    heicJpeg(src).then(
      (jpeg) => live && setShown({ from: src, src: jpeg, failed: false }),
      () => live && setShown({ from: src, failed: true }),
    );
    return () => void (live = false);
  }, [src, heic]);
  if (!heic || !src) return { src, failed: false };
  return shown?.from === src ? { src: shown.src, failed: shown.failed } : { src: undefined, failed: false };
}

/** An <img> that shows HEIC and HEIF photos too (`heic`), from a JPEG made of them; `onError` also when that can't be made. */
export function Img({ heic, src, onError, alt, ...rest }: Omit<ImgHTMLAttributes<HTMLImageElement>, "src" | "onError"> & { heic: boolean; src?: string; onError?: () => void }) {
  const shown = useHeicSrc(src, heic);
  useEffect(() => {
    if (shown.failed) onError?.();
    // Only when it fails, not each time the parent draws a new onError.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown.failed]);
  // eslint-disable-next-line @next/next/no-img-element -- a local file or the LAN host's, not optimisable by Next
  return <img src={shown.src} alt={alt} onError={onError} {...rest} />;
}
