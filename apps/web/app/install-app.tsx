"use client";

import { useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { CloseIcon, FILLED_BUTTON, Logo, Sheet, ShareIcon, TEXT_BUTTON } from "./ui";

/** Chrome's own "install" offer; it only exists once the browser decides the page can be installed. */
type InstallOffer = Event & { prompt(): Promise<void> };

const DISMISSED_KEY = "landrop.install-dismissed";
/** Set once the app has been offered on opening, for this visit: "Not now" waits for the next scan. */
const PROMPTED_KEY = "landrop.app-prompted";
const INSTALLED_KEY = "landrop.installed";
let offer: InstallOffer | undefined;
/** The AirVite Android app, which the host serves next to this page when its release includes one, downloaded as AirVite.apk. */
const APK_PATH = "/AirVite.apk";
let apkServed = false;
/** The check for the app has answered (either way), so an Android browser knows whether it may use the page. */
let apkChecked = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
/** Inside the LANDrop Android app, which needs no installing. */
const inAndroidApp = () => typeof window !== "undefined" && "LANDropApp" in window;

function markInstalled() {
  try {
    localStorage.setItem(INSTALLED_KEY, "1");
  } catch {
    // Private browsing: it simply asks again next time.
  }
}

if (typeof window !== "undefined") {
  // Opened from the home screen icon (the manifest's start URL): it's installed, whatever the browser says.
  if (new URLSearchParams(location.search).get("source") === "home") {
    markInstalled();
  }
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    offer = e as InstallOffer;
    notify();
  });
  if (/Android/.test(navigator.userAgent) && !inAndroidApp()) {
    void fetch(APK_PATH, { method: "HEAD" })
      .then((res) => {
        apkServed = res.ok;
      })
      .catch(() => undefined)
      .finally(() => {
        apkChecked = true;
        notify();
      });
  }
  window.addEventListener("appinstalled", () => {
    markInstalled();
    offer = undefined;
    notify();
  });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Where installing makes sense: a phone's browser that isn't already running LANDrop as an app. */
type Kind = "none" | "ios" | "android" | "android-ready" | "android-app";

function read(): Kind {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const android = /Android/.test(ua);
  if ((!ios && !android) || inAndroidApp()) return "none";
  // The app finds the computer by itself after the router gives it a new address, which a home screen shortcut
  // can't, so it's offered even where the shortcut was added.
  if (android && apkServed) return "android-app";
  const installed = matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone;
  if (installed || installedBefore()) return "none";
  return ios ? "ios" : offer ? "android-ready" : "android";
}

function installedBefore() {
  try {
    return localStorage.getItem(INSTALLED_KEY) === "1";
  } catch {
    return false;
  }
}

function promptedThisVisit() {
  try {
    return sessionStorage.getItem(PROMPTED_KEY) === "1";
  } catch {
    return false;
  }
}

function dismissed() {
  try {
    return localStorage.getItem(DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}

/** What the install button does, and the steps sheet for browsers that can't install with one tap. */
export function useInstallApp({ offerOnOpen = false } = {}) {
  const kind = useSyncExternalStore(subscribe, read, (): Kind => "none");
  const [steps, setSteps] = useState(false);
  const [hidden, setHidden] = useState(dismissed);
  const [prompted, setPrompted] = useState(promptedThisVisit);
  const settle = () => {
    setPrompted(true);
    try {
      sessionStorage.setItem(PROMPTED_KEY, "1");
    } catch {
      // Private browsing: it offers again next time.
    }
  };
  const dismiss = () => {
    setHidden(true);
    try {
      localStorage.setItem(DISMISSED_KEY, "1");
    } catch {
      // Private browsing: it simply asks again next time.
    }
  };
  const offering = offerOnOpen && !steps && kind === "android-app" && !prompted;
  return {
    kind,
    /** The app is being offered on opening: whatever else would open first waits for an answer. */
    offering,
    /** The banner is offered until it's dismissed; the Settings row stays. */
    banner: kind !== "none" && !hidden,
    dismiss,
    install() {
      settle();
      if (kind === "android-app") {
        const link = Object.assign(document.createElement("a"), { href: APK_PATH, download: "AirVite.apk" });
        link.click();
        return setSteps(true);
      }
      // LANDrop is on plain http, which Android only lets you add as a shortcut: its "Install app" fails there.
      if (offer && isSecureContext) void offer.prompt();
      else setSteps(true);
    },
    // Android can't tell when a shortcut was added, so once the steps have been shown the banner has done its job.
    // Opened in an Android browser (from the QR code, say) where the computer serves the app: it's offered at once.
    sheet: offering ? (
      <AppOffer
        onInstall={() => {
          const link = Object.assign(document.createElement("a"), { href: APK_PATH, download: "AirVite.apk" });
          link.click();
          settle();
          setSteps(true);
        }}
        onClose={settle}
      />
    ) : steps ? (
      <InstallSteps
        kind={kind === "ios" ? "ios" : kind === "android-app" ? "apk" : "shortcut"}
        onClose={() => {
          setSteps(false);
          dismiss();
        }}
      />
    ) : null,
  };
}

/** A card at the top of the chat list: add LANDrop to the home screen. Phones only. */
export function InstallBanner({ install, onDismiss, app }: { install: () => void; onDismiss: () => void; app?: boolean }) {
  return (
    <div className="page-in mx-3 mb-3 flex items-center gap-3 rounded-xl bg-chip-on p-3">
      <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-panel text-accent">
        <Logo size={26} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[14px] font-medium leading-5">{app ? "Get the AirVite app" : "Install AirVite"}</p>
        <p className="text-[13px] leading-5 text-chip-on-ink">{app ? "Recommended on Android. It finds this computer by itself, every time." : "Open it from your home screen, like an app."}</p>
      </div>
      <button onClick={install} className={`${FILLED_BUTTON} !px-4 !py-2`}>
        Install
      </button>
      <button onClick={onDismiss} aria-label="Not now" className="flex size-8 shrink-0 items-center justify-center rounded-lg text-chip-on-ink hover:bg-hover">
        <CloseIcon size={18} />
      </button>
    </div>
  );
}

/** A bouncing arrow at the screen edge where the browser's own button is, so nobody has to hunt for it. */
function Pointer({ ios }: { ios: boolean }) {
  return createPortal(
    <div
      aria-hidden
      className={`update-bob pointer-events-none fixed z-[60] flex flex-col items-center gap-1 text-white ${
        ios ? "bottom-1 right-5" : "right-3 top-1 flex-col-reverse"
      }`}
    >
      {ios && <span className="text-[12px] font-semibold">Share</span>}
      <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className={ios ? "" : "rotate-180"}>
        <path d="M12 4v14M6 12l6 6 6-6" />
      </svg>
    </div>,
    document.body,
  );
}

function InstallSteps({ kind, onClose }: { kind: "ios" | "shortcut" | "apk"; onClose: () => void }) {
  const ios = kind === "ios";
  if (kind === "apk") return <ApkSteps onClose={onClose} />;
  const steps = ios
    ? [
        <>
          Tap <ShareIcon size={18} /> Share at the bottom (under the &middot;&middot;&middot; menu on newer iPhones).
        </>,
        <>Choose &ldquo;Add to Home Screen&rdquo;.</>,
        <>Tap Add.</>,
      ]
    : [
        <>Tap the &#8942; menu at the top right of Chrome.</>,
        <>Choose &ldquo;Add to Home screen&rdquo; (not &ldquo;Install app&rdquo;, which can&rsquo;t work on a local network).</>,
        <>Tap Add.</>,
      ];
  return (
    <>
      <Pointer ios={ios} />
      <Sheet labelledBy="install-title" onClose={onClose}>
        <h2 id="install-title" className="px-6 pb-1 pt-1 text-[20px] font-semibold tracking-tight">
          Add AirVite to your home screen
        </h2>
        <p className="px-6 pb-3 text-[14px] text-muted">Three taps, then it opens from its own icon.</p>
        <ol className="flex flex-col gap-3 px-6 pb-3">
          {steps.map((step, i) => (
            <li key={i} className="flex items-start gap-3 text-[15px]">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-chip-on text-[13px] font-semibold text-chip-on-ink">{i + 1}</span>
              <span className="inline-flex flex-wrap items-center gap-1.5 pt-px">{step}</span>
            </li>
          ))}
        </ol>
        <div className="flex justify-end px-5 pt-2">
          <button onClick={onClose} className={TEXT_BUTTON} autoFocus>
            Got it
          </button>
        </div>
      </Sheet>
    </>
  );
}

/**
 * Offered as soon as LANDrop opens in an Android browser whose computer serves the app: one tap downloads it. A browser
 * only downloads on a tap, so this is as direct as it gets. It says plainly that the browser is meant for iPhones,
 * which have no app, and still lets you go on in it.
 */
/**
 * An Android phone's browser, where the computer has the app to give: only the app, never the page itself. The app
 * keeps the phone the same device and finds the computer by itself; the browser is for iPhones, which have none.
 * "checking" while the computer is asked; "open" on other devices, or where it has no app (an older release).
 */
export function useAndroidGate(): "checking" | "app" | "open" {
  return useSyncExternalStore(
    subscribe,
    () => (!/Android/.test(navigator.userAgent) || inAndroidApp() ? "open" : !apkChecked ? "checking" : apkServed ? "app" : "open"),
    () => "open",
  );
}

/** The whole page in an Android browser: get the app. */
export function AndroidAppOnly() {
  const [steps, setSteps] = useState(false);
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-panel px-6 text-center text-foreground">
      <span aria-hidden className="mb-4 flex size-20 items-center justify-center rounded-3xl bg-chip-on text-accent">
        <Logo size={48} />
      </span>
      <h1 className="text-[24px] font-semibold tracking-tight">On Android, AirVite is an app</h1>
      <p className="max-w-sm pt-2 text-[15px] leading-relaxed text-muted">
        Install it to chat and share files with this computer. It finds the computer by itself, even after the router restarts, and tells you about new messages.
      </p>
      <button
        onClick={() => {
          Object.assign(document.createElement("a"), { href: APK_PATH, download: "AirVite.apk" }).click();
          setSteps(true);
        }}
        className={`${FILLED_BUTTON} mt-6 w-full max-w-sm !py-3`}
        autoFocus
      >
        Download the app
      </button>
      {steps && <ApkSteps onClose={() => setSteps(false)} />}
    </main>
  );
}

function AppOffer({ onInstall, onClose }: { onInstall: () => void; onClose: () => void }) {
  return (
    <Sheet labelledBy="app-offer-title" onClose={onClose}>
      <div className="flex flex-col items-center px-6 pb-2 pt-2 text-center">
        <span aria-hidden className="mb-3 flex size-16 items-center justify-center rounded-2xl bg-chip-on text-accent">
          <Logo size={40} />
        </span>
        <h2 id="app-offer-title" className="text-[20px] font-semibold tracking-tight">
          On Android, use the app
        </h2>
        <p className="pt-1 text-[14px] text-muted">
          The browser is meant for iPhones, which have no app. The app finds this computer by itself, even after the router restarts, keeps you the same device, and tells you about new messages while it&rsquo;s closed.
        </p>
      </div>
      <div className="flex flex-col gap-1 px-5 pb-2 pt-3">
        <button onClick={onInstall} className={`${FILLED_BUTTON} w-full !py-3`} autoFocus>
          Download the app
        </button>
        <button onClick={onClose} className={`${TEXT_BUTTON} w-full`}>
          Continue in the browser
        </button>
      </div>
    </Sheet>
  );
}

/** Installing the Android app from the file the host just sent: Android asks once to allow apps from Chrome. */
function ApkSteps({ onClose }: { onClose: () => void }) {
  const steps = [
    <>When the download finishes, tap &ldquo;Open&rdquo; (or open AirVite.apk from Downloads).</>,
    <>If Android says it can&rsquo;t install apps from this source, tap Settings and turn on &ldquo;Allow from this source&rdquo;, then go back.</>,
    <>Tap Install, then open AirVite.</>,
  ];
  return (
    <Sheet labelledBy="apk-title" onClose={onClose}>
      <h2 id="apk-title" className="px-6 pb-1 pt-1 text-[20px] font-semibold tracking-tight">
        Install the AirVite app
      </h2>
      <p className="px-6 pb-3 text-[14px] text-muted">It finds this computer by itself, even after the router restarts, and keeps you the same device.</p>
      <ol className="flex flex-col gap-3 px-6 pb-3">
        {steps.map((step, i) => (
          <li key={i} className="flex items-start gap-3 text-[15px]">
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-chip-on text-[13px] font-semibold text-chip-on-ink">{i + 1}</span>
            <span className="pt-px">{step}</span>
          </li>
        ))}
      </ol>
      <div className="flex justify-end px-5 pt-2">
        <button onClick={onClose} className={TEXT_BUTTON} autoFocus>
          Got it
        </button>
      </div>
    </Sheet>
  );
}
