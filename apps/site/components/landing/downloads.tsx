"use client";

import { Android, Apple, Import, Scan, Windows, type Icon } from "iconsax-react";
import { DOWNLOADS, downloadUrl, useRecommended, type DownloadKey } from "@/lib/platform";

/** The installer for this visitor's device, as the hero's main button. */
export function HeroDownload() {
  const key = useRecommended();
  return (
    <a className="btn" href={downloadUrl(key)}>
      <Import size={22} color="currentColor" aria-hidden="true" />
      {DOWNLOADS[key].label}
    </a>
  );
}

const TILES: { key: DownloadKey; name: string; note: string; Icon: Icon }[] = [
  { key: "mac-arm64", name: "Mac", note: "Apple silicon, M1 or newer", Icon: Apple },
  { key: "mac-x64", name: "Mac with Intel", note: "Older Macs, before the M1", Icon: Apple },
  { key: "win-x64", name: "Windows", note: "10 and 11", Icon: Windows },
  { key: "android", name: "Android", note: "APK file", Icon: Android },
];

/** Every installer: the one for this device large, the rest beside it. Phones without the app just scan the QR. */
export function DownloadGrid() {
  const key = useRecommended();
  const mine = TILES.find((t) => t.key === key)!;
  return (
    <div className="dl">
      <a className="mine" href={downloadUrl(key)} data-tilt>
        <mine.Icon size={64} color="currentColor" variant="Bold" aria-hidden="true" />
        <span><b>{mine.name}</b><small>{mine.note}</small></span>
        <span className="go"><Import size={22} color="currentColor" aria-hidden="true" />Download</span>
      </a>
      {TILES.filter((t) => t !== mine).map((t) => (
        <a key={t.key} href={downloadUrl(t.key)} data-tilt>
          <t.Icon size={32} color="currentColor" variant="Bold" aria-hidden="true" />
          <span><b>{t.name}</b><small>{t.note}</small></span>
          <Import className="get-it" size={22} color="currentColor" aria-hidden="true" />
        </a>
      ))}
      <a href="#guests" data-tilt>
        <Scan size={32} color="currentColor" variant="Bold" aria-hidden="true" />
        <span><b>iPhone and others</b><small>Nothing to install, just scan the QR</small></span>
      </a>
    </div>
  );
}
