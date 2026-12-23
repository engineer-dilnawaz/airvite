import { useEffect, useState, type ImgHTMLAttributes } from "react";
import { videoStill } from "./thumb";

/**
 * A video's tile as a still picture, made from the video once (see videoStill), not a <video> kept on the page: nothing
 * until it's made; `onError` when it can't be.
 */
export function VideoStill({ src, onError, alt = "", ...rest }: Omit<ImgHTMLAttributes<HTMLImageElement>, "src" | "onError"> & { src: string; onError?: () => void }) {
  const [still, setStill] = useState<{ from: string; url?: string }>();
  useEffect(() => {
    let live = true;
    void videoStill(src).then((url) => live && setStill({ from: src, url }));
    return () => void (live = false);
  }, [src]);
  const failed = still?.from === src && !still.url;
  useEffect(() => {
    if (failed) onError?.();
    // Only when it fails, not each time the parent draws a new onError.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [failed]);
  const url = still?.from === src ? still.url : undefined;
  // eslint-disable-next-line @next/next/no-img-element -- a picture made here, not optimisable by Next
  return url ? <img src={url} alt={alt} draggable={false} {...rest} /> : null;
}
