"use client";

import { routes, type GuestInvite } from "@landrop/protocol";
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { BackIcon, ICON_BUTTON, SaveIcon, ShareIcon, copyText } from "./ui";

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** The links other devices can open to join: this page's own address, or the host's network addresses when it's "localhost". */
export async function shareableLinks(networkAddresses: () => Promise<string[]>): Promise<string[]> {
  if (!LOOPBACK.has(location.hostname)) return [location.origin];
  // Keep this page's port, so `next dev` shares its own port rather than the server's.
  const hosts = (await networkAddresses()).map((u) => new URL(u).hostname);
  return hosts.map((host) => `${location.protocol}//${host}${location.port ? `:${location.port}` : ""}`);
}

/** Data modules: near-black dots, which every camera reads; only the corner eyes and the logo carry the accent. */
const INK = "#111317";

let qrIds = 0;

/**
 * The join code as SVG: round dots, rounded corner eyes and the LANDrop drop in the middle. Error
 * correction "H" leaves room for the logo, which covers far less than the 30% it can recover.
 * `animate` adds the reveal for the screen; the saved image is drawn without it, or it would be blank.
 */
function qrSvg(text: string, accent: string, animate: boolean): string {
  // The mask's id is unique on the page, so two codes on screen never borrow each other's reveal.
  const id = `qr-reveal-${++qrIds}`;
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

  // Every dot in one path, so the reveal animates a single thing however dense the code is.
  let dots = "";
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++) {
      if (!at(r, c) || inEye(r, c) || inHole(r, c)) continue;
      dots += `M${c + 0.08} ${r + 0.5}a.42 .42 0 1 0 .84 0a.42 .42 0 1 0 -.84 0`;
    }
  const eye = ([r, c]: number[]) =>
    `<rect x="${c + 0.5}" y="${r + 0.5}" width="6" height="6" rx="1.8" fill="none" stroke="${accent}" stroke-width="1"/>` +
    `<rect class="qr-eye" x="${c + 2}" y="${r + 2}" width="3" height="3" rx="0.9" fill="${accent}"/>`;
  const s = hole - 1;
  const logo =
    `<g transform="translate(${start + 0.5} ${start + 0.5}) scale(${s / 24})">` +
    `<rect width="24" height="24" rx="6" fill="${accent}"/>` +
    `<g fill="none" stroke="#fff" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 17.4L8.5 6.6L12.5 17.4" stroke-width="2.1"/>` +
    `<path d="M11.5 6.6L15.5 17.4L19.5 6.6" stroke-width="2.1"/><path d="M6.4 13.9Q8.5 12 10.6 13.9" stroke-width="1.4"/></g></g>`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg"${animate ? ' class="qr-in"' : ""} viewBox="-2 -2 ${n + 4} ${n + 4}" shape-rendering="geometricPrecision">` +
    `<rect x="-2" y="-2" width="${n + 4}" height="${n + 4}" fill="#fff"/>` +
    // On screen the dots ripple in from the centre: one soft-edged circle in a mask grows out (see .qr-reveal).
    (animate
      ? `<mask id="${id}" maskUnits="userSpaceOnUse" x="-2" y="-2" width="${n + 4}" height="${n + 4}">` +
        `<radialGradient id="${id}-fade"><stop offset="0.75" stop-color="#fff"/><stop offset="1" stop-color="#000"/></radialGradient>` +
        `<circle class="qr-reveal" cx="${n / 2}" cy="${n / 2}" r="${(n * 0.71 + 1) / 0.75}" fill="url(#${id}-fade)"/></mask>`
      : "") +
    `<path fill="${INK}"${animate ? ` mask="url(#${id})"` : ""} d="${dots}"/>${eyes.map(eye).join("")}${logo}</svg>`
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

/** "9:42": what's left of an invite, as the code's quiet countdown says it. */
const left = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/**
 * A link's QR code, drawn for the screen (`svg`, with its reveal) and as a PNG for saving and sharing (`png`), in the
 * accent the screen shows; both undefined without a link. Made again only when the link changes.
 */
export function useQr(url: string | undefined): { svg?: string; png?: string } {
  const [made, setMade] = useState<{ url: string; svg: string; png?: string }>();
  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent-fill").trim() || "#04855d";
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the code depends on the address just found
    setMade({ url, svg: qrSvg(url, "var(--accent-fill)", true) });
    qrPng(qrSvg(url, accent, false)).then((png) => !cancelled && setMade((m) => (m?.url === url ? { ...m, png } : m)));
    return () => {
      cancelled = true;
    };
  }, [url]);
  return made && made.url === url ? { svg: made.svg, png: made.png } : {};
}

/** The code itself, always dark on white (cameras read QR codes best that way, in light or dark mode); `placeholder` until it's drawn. */
export function QrBox({ svg, label, placeholder }: { svg?: string; label: string; placeholder: string }) {
  return (
    <div className="relative mt-6">
      <div className="relative flex size-72 items-center justify-center rounded-[28px] bg-white p-3">
        {svg ? (
          <div role="img" aria-label={label} className="qr-code size-full" dangerouslySetInnerHTML={{ __html: svg }} />
        ) : (
          <p className="px-4 text-[13px] text-neutral-500">{placeholder}</p>
        )}
      </div>
    </div>
  );
}

/**
 * The usual code stops at our site for a second (so a returning browser is recognised); the offline one goes straight to
 * this computer, for a phone with no internet.
 */
export function OfflineSwitch({ offline, onChange, lead = "Guest has no internet?" }: { offline: boolean; onChange: (offline: boolean) => void; lead?: string }) {
  return (
    <button onClick={() => onChange(!offline)} className="mt-1 rounded-full px-3 py-1 text-[13px] text-muted hover:bg-hover">
      {offline ? "Show the usual code" : `${lead} Show the offline code`}
    </button>
  );
}

/**
 * Invite a guest, as the Android app's Devices → Invite a guest: a QR code any browser on this Wi-Fi opens to chat with
 * this computer alone, on the guest page, no app needed. A fresh invite each time it opens, good for ten minutes, and a
 * new one by itself when that runs out. Its key is after `#`, so the link never takes it to any server. "Get AirVite"
 * shares the host's download page instead, so a friend installs AirVite from it without the internet.
 */
export function JoinPane({
  networkAddresses,
  invite,
  onClose,
}: {
  /** The host's addresses on its networks, e.g. ["http://192.168.0.102:4545"], for Get AirVite. */
  networkAddresses: () => Promise<string[]>;
  /** A fresh guest invite from this computer (routes.guestInvite). */
  invite: () => Promise<GuestInvite>;
  onClose: () => void;
}) {
  const [urls, setUrls] = useState<string[]>();
  const [chosen, setChosen] = useState(0);
  const [copied, setCopied] = useState(false);
  const [getApp, setGetApp] = useState(false);
  /** The invite straight to this computer instead of through our site: for a guest whose phone has no internet. */
  const [offline, setOffline] = useState(false);
  /** The invite shown now; undefined while it's made, null when it can't be (no Wi-Fi). */
  const [guestInvite, setGuestInvite] = useState<GuestInvite | null>();
  const [problem, setProblem] = useState<string>();
  const [now, setNow] = useState(() => Date.now());
  const address = urls?.[chosen];
  const url = getApp ? address && address + routes.getLanDrop : offline ? guestInvite?.direct : guestInvite?.url;

  useEffect(() => {
    if (!getApp) return;
    let cancelled = false;
    shareableLinks(networkAddresses).then(
      (found) => !cancelled && setUrls(found),
      () => !cancelled && setUrls([]),
    );
    return () => {
      cancelled = true;
    };
  }, [networkAddresses, getApp]);

  // A fresh invite as the pane opens, and again each time the one shown runs out.
  const expired = !!guestInvite && now >= guestInvite.until;
  useEffect(() => {
    if (getApp || (guestInvite && !expired)) return;
    let cancelled = false;
    invite().then(
      (made) => {
        if (cancelled) return;
        setGuestInvite(made);
        setProblem(undefined);
        setCopied(false);
      },
      (err: Error) => {
        if (cancelled) return;
        setGuestInvite(null);
        setProblem(err.message);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [invite, getApp, guestInvite, expired]);
  // The countdown, once a second while the code shows.
  useEffect(() => {
    if (getApp || !guestInvite) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [getApp, guestInvite]);

  const { svg, png } = useQr(url);

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-panel md:bg-bar">
      <header className="flex h-16 shrink-0 items-center gap-1 px-2 pt-[env(safe-area-inset-top)] box-content md:box-border md:px-8 md:pt-0">
        <button onClick={onClose} className={`${ICON_BUTTON} text-foreground md:hidden`} aria-label="Back">
          <BackIcon />
        </button>
        <h2 id="join-title" className="flex-1 pl-2 text-[22px] font-bold md:pl-0">
          Invite a guest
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
                {on ? "Get AirVite" : "Invite"}
              </button>
            ))}
          </div>
          <p className="text-[14px] text-muted">
            {getApp
              ? "A friend scans this to download AirVite from this computer. No internet needed."
              : "Scan with any phone or computer on this Wi-Fi. They chat with this computer in their browser. The code works for 10 minutes."}
          </p>

          <QrBox
            svg={url ? svg : undefined}
            label={getApp ? `QR code for ${url}` : "QR code to chat with this computer as a guest"}
            placeholder={getApp ? (urls?.length === 0 ? "This computer isn't on a network." : "Making code…") : guestInvite === null ? (problem ?? "") : "Making code…"}
          />

          {getApp ? (
            <p className="mt-6 text-[14px] text-muted">Android, Mac and Windows. iPhones just use the browser.</p>
          ) : (
            guestInvite && (
              <>
                <p className="mt-4 text-[13px] tabular-nums text-muted" aria-live="off">
                  New code in {left(guestInvite.until - now)}
                </p>
                <OfflineSwitch
                  offline={offline}
                  onChange={(on) => {
                    setOffline(on);
                    setCopied(false);
                  }}
                />
              </>
            )
          )}

          {url && (
            <button
              onClick={() => {
                if (copyText(url)) setCopied(true);
              }}
              className={getApp ? "mt-5 rounded-full bg-field px-4 py-1.5 font-mono text-[13px] transition-all hover:brightness-95 active:scale-[0.97]" : "mt-4 rounded-full bg-field px-5 py-2 text-[14px] font-medium transition-all hover:brightness-95 active:scale-[0.97]"}
              aria-label={getApp ? `Copy ${url}` : "Copy the invite link"}
            >
              {copied ? "Copied" : getApp ? url.replace(/^https?:\/\//, "") : "Copy link"}
            </button>
          )}
          {getApp && urls && urls.length > 1 && (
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
          {url && png && <ShareActions url={url} qr={png} title={getApp ? "Get AirVite" : "Join AirVite"} />}
        </div>
      </div>
    </div>
  );
}

const ACTION = "flex flex-1 flex-col items-center gap-1.5 rounded-xl bg-field px-2 py-3 text-[13px] transition-all hover:brightness-95 active:scale-[0.97]";

/**
 * Save the code as an image, or send the link to another app. The system share sheet only exists
 * on secure pages (LANDrop opened as localhost); phones reach LANDrop over plain http, so they get
 * links that hand the address to WhatsApp, Messages or email instead.
 */
export function ShareActions({ url, qr, title }: { url: string; qr: string; title: string }) {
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
