"use client";

import { routes } from "@landrop/protocol";
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { BackIcon, ICON_BUTTON, SaveIcon, ShareIcon, copyText } from "./ui";
import { useCountUp } from "./welcome-stats";

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** The links other devices can open to join: this page's own address, or the host's network addresses when it's "localhost". */
export async function shareableLinks(networkAddresses: () => Promise<string[]>): Promise<string[]> {
  if (!LOOPBACK.has(location.hostname)) return [location.origin];
  // Keep this page's port, so `next dev` shares its own port rather than the server's.
  const hosts = (await networkAddresses()).map((u) => new URL(u).hostname);
  return hosts.map((host) => `${location.protocol}//${host}${location.port ? `:${location.port}` : ""}`);
}

/** The address the code itself opens: tagged, so the host can count scans. Typed and shared links stay plain. */
const scanUrl = (url: string) => `${url}/?via=qr`;

/** Data modules: near-black dots, which every camera reads; only the corner eyes and the logo carry the accent. */
const INK = "#111317";

/**
 * The join code as SVG: round dots, rounded corner eyes and the LANDrop drop in the middle. Error
 * correction "H" leaves room for the logo, which covers far less than the 30% it can recover.
 * `animate` adds the reveal for the screen; the saved image is drawn without it, or it would be blank.
 */
function qrSvg(text: string, accent: string, animate: boolean): string {
  const { modules } = QRCode.create(text, { errorCorrectionLevel: "H" });
  const n = modules.size;
  const at = (r: number, c: number) => modules.data[r * n + c] === 1;
  const eyes = [
    [0, 0],
    [0, n - 7],
    [n - 7, 0],
  ];
  const inEye = (r: number, c: number) => eyes.some(([er, ec]) => r >= er && r < er + 7 && c >= ec && c < ec + 7);
  // An odd-sized clear square in the centre for the logo.
  const hole = Math.floor(n * 0.11) * 2 + 1;
  const start = (n - hole) / 2;
  const inHole = (r: number, c: number) => r >= start - 0.5 && r < start + hole + 0.5 && c >= start - 0.5 && c < start + hole + 0.5;

  const dots: string[] = [];
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++) {
      if (!at(r, c) || inEye(r, c) || inHole(r, c)) continue;
      // Ripples out from the centre on screen.
      const delay = animate ? ` style="animation-delay:${Math.round(Math.hypot(r - n / 2, c - n / 2) * 18)}ms"` : "";
      dots.push(`<circle class="qr-dot" cx="${c + 0.5}" cy="${r + 0.5}" r="0.42"${delay}/>`);
    }
  const eye = ([r, c]: number[]) =>
    `<rect x="${c + 0.5}" y="${r + 0.5}" width="6" height="6" rx="1.8" fill="none" stroke="${accent}" stroke-width="1"/>` +
    `<rect class="qr-eye" x="${c + 2}" y="${r + 2}" width="3" height="3" rx="0.9" fill="${accent}"/>`;
  const s = hole - 1;
  const logo =
    `<g transform="translate(${start + 0.5} ${start + 0.5}) scale(${s / 24})">` +
    `<rect width="24" height="24" rx="6" fill="${accent}"/>` +
    `<g fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round"><path d="M4.3 8.2a9.6 9.6 0 0 1 15.4 0" opacity=".55"/><path d="M6.4 10.6a6.8 6.8 0 0 1 11.2 0" opacity=".8"/></g>` +
    `<path fill="#fff" d="M12 8.6S8.9 13 8.9 14.9a3.1 3.1 0 0 0 6.2 0C15.1 13 12 8.6 12 8.6Z"/></g>`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-2 -2 ${n + 4} ${n + 4}" shape-rendering="geometricPrecision">` +
    `<rect x="-2" y="-2" width="${n + 4}" height="${n + 4}" fill="#fff"/>` +
    `<g fill="${INK}">${dots.join("")}</g>${eyes.map(eye).join("")}${logo}</svg>`
  );
}

/** The code as a PNG, for saving and sharing: drawn from the same SVG, in the accent the screen shows. */
async function qrPng(svg: string): Promise<string> {
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1024;
  canvas.getContext("2d")!.drawImage(img, 0, 0, 1024, 1024);
  return canvas.toDataURL("image/png");
}

/**
 * The join screen: a QR code other devices scan, and how many times it has been. A page opened by
 * its network address shares that address; one opened as "localhost" on the host asks the server
 * for its network addresses, since "localhost" means nothing to a phone. "Get LANDrop" shares the
 * host's download page instead, so a friend installs LANDrop from it without the internet.
 */
export function JoinPane({
  networkAddresses,
  scans,
  onClose,
}: {
  /** The host's addresses on its networks, e.g. ["http://192.168.0.102:4545"]. */
  networkAddresses: () => Promise<string[]>;
  /** How many times a page has been opened from the code, live from the host. */
  scans: number;
  onClose: () => void;
}) {
  const [urls, setUrls] = useState<string[]>();
  const [chosen, setChosen] = useState(0);
  const [svg, setSvg] = useState<string>();
  const [png, setPng] = useState<string>();
  const [copied, setCopied] = useState(false);
  const [getApp, setGetApp] = useState(false);
  const address = urls?.[chosen];
  const url = address && (getApp ? address + routes.getLanDrop : address);

  useEffect(() => {
    let cancelled = false;
    shareableLinks(networkAddresses).then(
      (found) => !cancelled && setUrls(found),
      () => !cancelled && setUrls([]),
    );
    return () => {
      cancelled = true;
    };
  }, [networkAddresses]);

  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent-fill").trim() || "#04855d";
    const text = getApp ? url : scanUrl(url);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the code depends on the address just found
    setSvg(qrSvg(text, "var(--accent-fill)", true));
    qrPng(qrSvg(text, accent, false)).then((data) => !cancelled && setPng(data));
    return () => {
      cancelled = true;
    };
  }, [url, getApp]);

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-panel md:bg-bar">
      <header className="flex h-16 shrink-0 items-center gap-1 px-2 pt-[env(safe-area-inset-top)] box-content md:box-border md:px-8 md:pt-0">
        <button onClick={onClose} className={`${ICON_BUTTON} text-foreground md:hidden`} aria-label="Back">
          <BackIcon />
        </button>
        <h2 id="join-title" className="flex-1 pl-2 text-[22px] font-bold md:pl-0">
          Add a device
        </h2>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="page-in mx-auto flex w-full max-w-md flex-col items-center px-6 pb-10 pt-2 text-center" aria-labelledby="join-title">
          <div className="mb-4 flex gap-1.5">
            {[false, true].map((on) => (
              <button
                key={String(on)}
                onClick={() => {
                  setGetApp(on);
                  setCopied(false);
                }}
                aria-pressed={getApp === on}
                className={`rounded-full px-3.5 py-1.5 text-[13px] ${getApp === on ? "bg-chip-on font-medium text-chip-on-ink" : "text-muted hover:bg-hover"}`}
              >
                {on ? "Get LANDrop" : "Join"}
              </button>
            ))}
          </div>
          <p className="text-[14px] text-muted">
            {getApp ? "A friend scans this to download LANDrop from this computer. No internet needed." : "Scan with a phone camera. It must be on the same Wi-Fi."}
          </p>

          <div className="relative mt-6">
            {!getApp && <ScanRipple scans={scans} />}
            {/* Always dark on white: cameras read QR codes best that way, in light or dark mode. */}
            <div className="relative flex size-72 items-center justify-center rounded-[28px] bg-white p-3">
              {svg && url ? (
                <div role="img" aria-label={`QR code for ${url}`} className="qr-code size-full" dangerouslySetInnerHTML={{ __html: svg }} />
              ) : (
                <p className="text-[13px] text-neutral-500">{urls?.length === 0 ? "This computer isn't on a network." : "Making code…"}</p>
              )}
            </div>
          </div>

          {getApp ? <p className="mt-6 text-[14px] text-muted">Android, Mac and Windows. iPhones just use the browser.</p> : <ScanCount scans={scans} />}

          {url && (
            <button
              onClick={() => {
                if (copyText(url)) setCopied(true);
              }}
              className="mt-5 rounded-full bg-field px-4 py-1.5 font-mono text-[13px] transition-all hover:brightness-95 active:scale-[0.97]"
              aria-label={`Copy ${url}`}
            >
              {copied ? "Copied" : url.replace(/^https?:\/\//, "")}
            </button>
          )}
          {urls && urls.length > 1 && (
            // A host on several networks (Wi-Fi and Ethernet, say) can be reached by more than one address.
            <div className="mt-2 flex flex-wrap justify-center gap-1.5">
              {urls.map((u, i) => (
                <button
                  key={u}
                  onClick={() => {
                    setChosen(i);
                    setCopied(false);
                  }}
                  aria-pressed={i === chosen}
                  className={`rounded-full px-3 py-1 text-[12px] ${i === chosen ? "bg-chip-on text-chip-on-ink" : "text-muted hover:bg-hover"}`}
                >
                  {new URL(u).hostname}
                </button>
              ))}
            </div>
          )}
          {url && png && <ShareActions url={url} qr={png} getApp={getApp} />}
        </div>
      </div>
    </div>
  );
}

/** The live scan total: counts up and bumps whenever someone opens LANDrop from the code. */
function ScanCount({ scans }: { scans: number }) {
  const shown = Math.round(useCountUp(scans));
  return (
    <p className="mt-6 flex items-baseline gap-2" aria-live="polite">
      <span key={scans} className="stat-bump text-[32px] font-semibold tabular-nums tracking-tight">
        {shown.toLocaleString()}
      </span>
      <span className="text-[14px] text-muted">{shown === 1 ? "scan" : "scans"}</span>
    </p>
  );
}

/** A ring that spreads from the code each time it is scanned; nothing on first show. */
function ScanRipple({ scans }: { scans: number }) {
  const [first] = useState(scans);
  if (scans === first) return null;
  return <span key={scans} aria-hidden className="qr-ripple absolute inset-0 rounded-[28px] bg-accent" />;
}

const ACTION = "flex flex-1 flex-col items-center gap-1.5 rounded-xl bg-field px-2 py-3 text-[13px] transition-all hover:brightness-95 active:scale-[0.97]";

/**
 * Save the code as an image, or send the link to another app. The system share sheet only exists
 * on secure pages (LANDrop opened as localhost); phones reach LANDrop over plain http, so they get
 * links that hand the address to WhatsApp, Messages or email instead.
 */
function ShareActions({ url, qr, getApp }: { url: string; qr: string; getApp: boolean }) {
  const title = getApp ? "Get LANDrop" : "Join LANDrop";
  const text = `${title} on our Wi-Fi: ${url}`;
  const [file, setFile] = useState<File>();
  useEffect(() => {
    let cancelled = false;
    fetch(qr)
      .then((r) => r.blob())
      .then((blob) => new File([blob], `${title}.png`, { type: "image/png" }))
      .then((f) => !cancelled && navigator.canShare?.({ files: [f] }) && setFile(f));
    return () => {
      cancelled = true;
    };
  }, [qr, title]);

  return (
    <div className="mt-6 flex w-full gap-2">
      <a href={qr} download={`${title}.png`} className={ACTION}>
        <SaveIcon size={22} />
        Save image
      </a>
      {file ? (
        <button
          onClick={() => navigator.share({ files: [file], title, text }).catch(() => {})}
          className={ACTION}
        >
          <ShareIcon size={22} />
          Share
        </button>
      ) : (
        <>
          <a href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener" className={ACTION}>
            <ShareIcon size={22} />
            WhatsApp
          </a>
          <a href={`sms:?&body=${encodeURIComponent(text)}`} className={ACTION}>
            <ShareIcon size={22} />
            Messages
          </a>
          <a href={`mailto:?subject=${encodeURIComponent(title)}&body=${encodeURIComponent(text)}`} className={ACTION}>
            <ShareIcon size={22} />
            Email
          </a>
        </>
      )}
    </div>
  );
}
