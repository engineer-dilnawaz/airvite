/**
 * Turns a HEIC or HEIF photo into a JPEG off the page's thread, as Chromium can't draw them: the browser's own decoder
 * when it has one (Safari), else libheif (LGPL-3.0, its own unchanged file, loaded only the first time it's needed).
 * Never longer than `side` on its long side. The photo itself is never changed; this is only for showing it.
 */
export type HeicRequest = { id: number; bytes: ArrayBuffer; side: number };
export type HeicReply = { id: number; jpeg?: Blob; error?: string };

type HeifImage = {
  get_width(): number;
  get_height(): number;
  display(target: ImageData, done: (shown: ImageData | null) => void): void;
  free?(): void;
};
type Libheif = { HeifDecoder: new () => { decode(bytes: Uint8Array): HeifImage[] } };

let libheif: Promise<Libheif> | undefined;

async function decodeWithLibheif(bytes: ArrayBuffer): Promise<OffscreenCanvas> {
  // @ts-expect-error -- the bundle ships no types of its own
  libheif ??= import("libheif-js/libheif-wasm/libheif-bundle.mjs").then((m: { default: () => Libheif }) => m.default());
  const lib = await libheif;
  const images = new lib.HeifDecoder().decode(new Uint8Array(bytes));
  const image = images[0];
  if (!image) throw new Error("Not a HEIC photo");
  try {
    const width = image.get_width();
    const height = image.get_height();
    const pixels = await new Promise<ImageData>((resolve, reject) =>
      image.display(new ImageData(width, height), (shown) => (shown ? resolve(shown) : reject(new Error("Couldn't read the photo")))),
    );
    const canvas = new OffscreenCanvas(width, height);
    canvas.getContext("2d")!.putImageData(pixels, 0, 0);
    return canvas;
  } finally {
    for (const i of images) i.free?.();
  }
}

async function toJpeg(bytes: ArrayBuffer, side: number): Promise<Blob> {
  let source: ImageBitmap | OffscreenCanvas;
  try {
    source = await createImageBitmap(new Blob([bytes]));
  } catch {
    source = await decodeWithLibheif(bytes);
  }
  const scale = Math.min(1, side / Math.max(source.width, source.height));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(source.width * scale)), Math.max(1, Math.round(source.height * scale)));
  const context = canvas.getContext("2d")!;
  context.imageSmoothingQuality = "high";
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  if ("close" in source) source.close();
  return canvas.convertToBlob({ type: "image/jpeg", quality: 0.85 });
}

self.onmessage = async (event: MessageEvent<HeicRequest>) => {
  const { id, bytes, side } = event.data;
  try {
    self.postMessage({ id, jpeg: await toJpeg(bytes, side) } satisfies HeicReply);
  } catch (error) {
    self.postMessage({ id, error: error instanceof Error ? error.message : String(error) } satisfies HeicReply);
  }
};
