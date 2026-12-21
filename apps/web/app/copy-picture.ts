import { markOwnCopy } from "./copy-offer";

/**
 * Whether this browser will put a picture on the clipboard at all: only a secure page (this device's own, or
 * https), with the permission not refused. Asked once, so the button is only offered where it works.
 */
let pictureCopying: Promise<boolean> | undefined;
export function canCopyPictures(): Promise<boolean> {
  pictureCopying ??= (async () => {
    if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) return false;
    try {
      // Chrome answers; Firefox has no such permission to ask about and allows the copy itself.
      return (await navigator.permissions.query({ name: "clipboard-write" as PermissionName })).state !== "denied";
    } catch {
      return true;
    }
  })();
  return pictureCopying;
}

/**
 * Puts a picture on the clipboard. Browsers take PNG and little else, so anything else is drawn once
 * and re-encoded; the clipboard is given the promise, so the whole thing still counts as this click.
 */
export async function copyPicture(url: string): Promise<boolean> {
  try {
    await navigator.clipboard.write([new ClipboardItem({ "image/png": asPng(url) })]);
    // AirVite's own copy: not offered back to send as something just copied.
    markOwnCopy();
    return true;
  } catch {
    return false;
  }
}

async function asPng(url: string): Promise<Blob> {
  const blob = await fetch(url).then((r) => r.blob());
  if (blob.type === "image/png") return blob;
  const picture = await createImageBitmap(blob);
  const canvas = document.createElement("canvas");
  canvas.width = picture.width;
  canvas.height = picture.height;
  canvas.getContext("2d")!.drawImage(picture, 0, 0);
  picture.close();
  return await new Promise<Blob>((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error("Couldn't read that picture"))), "image/png"));
}
