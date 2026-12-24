import { MAX_THUMB_LENGTH } from "@landrop/protocol";
import pLimit from "p-limit";
import { heicToJpeg, isHeic } from "./heic";

/**
 * Long sides of a preview, in pixels, the sharpest first: the biggest that fits in MAX_THUMB_LENGTH at a decent quality
 * is sent, so it isn't blurry at a bubble's width; older apps refuse anything longer. 160 always fits.
 */
const SIDES = [
  { side: 360, qualities: [0.7, 0.55] },
  { side: 280, qualities: [0.7, 0.55] },
  { side: 160, qualities: [0.7, 0.55, 0.4, 0.25] },
];
/** Photos bigger than this aren't decoded for a preview: it would take too long. */
const MAX_DECODE_BYTES = 40 * 1024 * 1024;

type Shape = { ratio?: number; seconds?: number };
type Preview = Shape & { thumb?: string };

/**
 * A photo's or video's small preview, as a JPEG data URL of at most MAX_THUMB_LENGTH characters, sent with its message,
 * and its shape, measured from the same decoding. Empty when it can't be made in a few seconds: the others then see the
 * file's card until it arrives.
 */
export async function smallPreview(file: File): Promise<Preview> {
  const work = file.type.startsWith("image/") ? fromImage(file) : file.type.startsWith("video/") ? fromVideo(file) : undefined;
  if (!work) return {};
  const timeout = new Promise<Preview>((r) => setTimeout(() => r({}), 4000));
  return Promise.race([work.catch((): Preview => ({})), timeout]);
}

/** Only shapes the others take: a sane ratio, and a length in whole seconds. */
function shapeOf(width: number, height: number, duration?: number): Shape {
  const ratio = width && height ? width / height : 0;
  return {
    ...(ratio > 0 && ratio <= 100 && { ratio: Math.round(ratio * 1000) / 1000 }),
    ...(duration !== undefined && Number.isFinite(duration) && { seconds: Math.round(duration) }),
  };
}

async function fromImage(file: File): Promise<Preview> {
  if (file.size > MAX_DECODE_BYTES) return {};
  // A HEIC photo this browser can't read is read from a JPEG of it, made off the page.
  const bitmap = await createImageBitmap(file).catch(async (error) => {
    if (!isHeic(file.type, file.name)) throw error;
    return createImageBitmap(await heicToJpeg(await file.arrayBuffer()));
  });
  try {
    return { thumb: encode(bitmap, bitmap.width, bitmap.height), ...shapeOf(bitmap.width, bitmap.height) };
  } finally {
    bitmap.close();
  }
}

/** A frame from just after the start, read from the file where it is, without loading the whole video. */
async function fromVideo(file: File): Promise<Preview> {
  const url = URL.createObjectURL(file);
  try {
    return await atFrame(url, (video) => ({ thumb: encode(video, video.videoWidth, video.videoHeight), ...shapeOf(video.videoWidth, video.videoHeight, video.duration) }));
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Opens the video at `url` on a frame from just after the start, hands it to `read`, then lets the video go at once: a
 * page may only have a few dozen at a time, and each holds its decoder and memory while it's there.
 */
async function atFrame<T>(url: string, read: (video: HTMLVideoElement) => T, timeoutMs = 4000): Promise<T> {
  const video = document.createElement("video");
  video.muted = true;
  video.preload = "metadata";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("too slow")), timeoutMs)));
  try {
    video.src = url;
    await Promise.race([new Promise((resolve, reject) => { video.onloadeddata = resolve; video.onerror = reject; }), late]);
    const seek = async (at: number) => {
      video.currentTime = at;
      await Promise.race([new Promise((resolve, reject) => { video.onseeked = resolve; video.onerror = reject; }), late]);
    };
    // Half a second in (the middle of a shorter one), as every device makes a video's still (the phones' Media.kt
    // still()); a dark one, a fade in from black, gives way to 3 s, then 10 s, in, and the first stays if all are dark.
    const first = Math.min(0.5, (video.duration || 1) / 2);
    await seek(first);
    for (const at of [3, 10]) {
      if (!dark(video) || !(at < video.duration)) break;
      await seek(at);
    }
    if (video.currentTime !== first && dark(video)) await seek(first);
    return read(video);
  } finally {
    clearTimeout(timer);
    video.removeAttribute("src");
    video.load();
  }
}

/** Whether a video's frame is all but black, as the phones judge it: its average under 24 of 255. */
function dark(video: HTMLVideoElement): boolean {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 16;
  const g = canvas.getContext("2d", { willReadFrequently: true });
  if (!g) return false;
  g.drawImage(video, 0, 0, 16, 16);
  const px = g.getImageData(0, 0, 16, 16).data;
  let sum = 0;
  for (let i = 0; i < px.length; i += 4) sum += px[i]! + px[i + 1]! + px[i + 2]!;
  return sum / (16 * 16 * 3) < 24;
}

/** Stills already made, by the video's address, the most recently shown last; the oldest go past STILLS_KEPT. */
const stills = new Map<string, Promise<string | undefined>>();
const STILLS_KEPT = 400;
/** Videos read for a still at once. */
const stillQueue = pLimit(2);

/**
 * A still of the video at `url`, as a small JPEG, for a tile: made once, a couple at a time. A tile kept a <video> each,
 * and scrolling an album of thousands piled up hundreds of them until the page stopped.
 */
export function videoStill(url: string): Promise<string | undefined> {
  const kept = stills.get(url);
  if (kept) {
    stills.delete(url);
    stills.set(url, kept);
    return kept;
  }
  const made = stillQueue(() => atFrame(url, (video) => encode(video, video.videoWidth, video.videoHeight))).catch(() => undefined);
  stills.set(url, made);
  if (stills.size > STILLS_KEPT) stills.delete(stills.keys().next().value!);
  return made;
}

function encode(source: CanvasImageSource, width: number, height: number) {
  if (!width || !height) return undefined;
  const canvas = document.createElement("canvas");
  // Smaller until it fits in a card.
  for (const { side, qualities } of SIDES) {
    const scale = Math.min(1, side / Math.max(width, height));
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    canvas.getContext("2d")!.drawImage(source, 0, 0, canvas.width, canvas.height);
    for (const quality of qualities) {
      const url = canvas.toDataURL("image/jpeg", quality);
      if (url.length <= MAX_THUMB_LENGTH && url.startsWith("data:image/jpeg;base64,")) return url;
    }
  }
  return undefined;
}

/**
 * A photo's or video's shape (width / height) and a video's length in whole seconds, for a streamed file's message: the
 * others have nothing of it to measure until they play it. Read from the file's header, never the whole file.
 */
export async function mediaShape(file: File): Promise<Shape> {
  const url = URL.createObjectURL(file);
  const work: Promise<Shape> = file.type.startsWith("video/")
    ? new Promise<Shape>((resolve, reject) => {
        const video = document.createElement("video");
        video.preload = "metadata";
        video.onloadedmetadata = () => {
          resolve(shapeOf(video.videoWidth, video.videoHeight, video.duration));
          video.removeAttribute("src");
          video.load();
        };
        video.onerror = reject;
        video.src = url;
      })
    : file.type.startsWith("image/")
      ? new Promise<Shape>((resolve, reject) => {
          const image = new Image();
          image.onload = () => resolve(shapeOf(image.naturalWidth, image.naturalHeight));
          image.onerror = reject;
          image.src = url;
        })
      : Promise.resolve({});
  const timeout = new Promise<Shape>((r) => setTimeout(() => r({}), 4000));
  try {
    return await Promise.race([work.catch((): Shape => ({})), timeout]);
  } finally {
    URL.revokeObjectURL(url);
  }
}
