"use client";

import { DOWNLOADS, downloadUrl, useRecommended, type DownloadKey } from "@/lib/platform";

/** The installer for this visitor's device, as the hero's main button. */
export function HeroDownload() {
  const key = useRecommended();
  return (
    <a className="btn" href={downloadUrl(key)}>
      {DOWNLOADS[key].label}
    </a>
  );
}

const TILES: { key: DownloadKey; name: string; note: string }[] = [
  { key: "mac-arm64", name: "Mac", note: "Apple silicon" },
  { key: "mac-x64", name: "Mac", note: "Intel" },
  { key: "win-x64", name: "Windows", note: "10 and 11" },
  { key: "android", name: "Android", note: "APK" },
];

/** Every installer, the one for this device first and filled in. Phones without the app just scan the QR. */
export function DownloadGrid() {
  const mine = useRecommended();
  const tiles = [...TILES.filter((t) => t.key === mine), ...TILES.filter((t) => t.key !== mine)];
  return (
    <div className="dl">
      {tiles.map((t) => (
        <a key={t.key} className={t.key === mine ? "mine" : undefined} href={downloadUrl(t.key)}>
          {t.name}
          <small>{t.key === mine ? `${t.note} · this device` : t.note}</small>
        </a>
      ))}
      <a href="#scan">
        iPhone & others<small>just scan the QR</small>
      </a>
    </div>
  );
}
