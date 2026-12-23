import { MAX_THUMB_LENGTH } from "@landrop/protocol";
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
    return { thumb: encode(video, video.videoWidth, video.videoHeight), ...shapeOf(video.videoWidth, video.videoHeight, video.duration) };
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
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
