import { MAX_THUMB_LENGTH } from "@landrop/protocol";

/** Long side of a preview, in pixels: enough to know the photo at a glance, small enough to travel with its message. */
const SIDE = 160;
/** Photos bigger than this aren't decoded for a preview: it would take too long. */
const MAX_DECODE_BYTES = 40 * 1024 * 1024;

/**
 * A photo's or video's small preview, as a JPEG data URL of at most MAX_THUMB_LENGTH characters, sent with its message.
 * Undefined when it can't be made in a few seconds: the others then see the file's card until it arrives.
 */
export async function smallPreview(file: File): Promise<string | undefined> {
  const work = file.type.startsWith("image/") ? fromImage(file) : file.type.startsWith("video/") ? fromVideo(file) : undefined;
  if (!work) return undefined;
  const timeout = new Promise<undefined>((r) => setTimeout(() => r(undefined), 4000));
  return Promise.race([work.catch(() => undefined), timeout]);
}

async function fromImage(file: File) {
  if (file.size > MAX_DECODE_BYTES) return undefined;
  const bitmap = await createImageBitmap(file);
  try {
    return encode(bitmap, bitmap.width, bitmap.height);
  } finally {
    bitmap.close();
  }
}

/** A frame from just after the start, read from the file where it is, without loading the whole video. */
async function fromVideo(file: File) {
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.muted = true;
  video.preload = "metadata";
  try {
    video.src = url;
    await new Promise((resolve, reject) => {
      video.onloadeddata = resolve;
      video.onerror = reject;
    });
    video.currentTime = Math.min(0.5, (video.duration || 1) / 2);
    await new Promise((resolve, reject) => {
      video.onseeked = resolve;
      video.onerror = reject;
    });
    return encode(video, video.videoWidth, video.videoHeight);
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

function encode(source: CanvasImageSource, width: number, height: number) {
  if (!width || !height) return undefined;
  const scale = Math.min(1, SIDE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  canvas.getContext("2d")!.drawImage(source, 0, 0, canvas.width, canvas.height);
  // Smaller until it fits in a card.
  for (const quality of [0.7, 0.55, 0.4, 0.25]) {
    const url = canvas.toDataURL("image/jpeg", quality);
    if (url.length <= MAX_THUMB_LENGTH && url.startsWith("data:image/jpeg;base64,")) return url;
  }
  return undefined;
}
