"use client";

import { useEffect, useState } from "react";
import { hopTo } from "@/lib/guest-hop";
import { chatOf, hashOf, readChats, removeChat, saveChat, writeChats, type SavedChat } from "@/lib/guest-chats";

/**
 * A guest's QR opens here: this browser's pass for the host is fetched (about a second), then the browser moves on to
 * the host's own page on the Wi-Fi. Without internet in time it moves on without the pass. Only the host tag is sent
 * here; the invite key after `#` never leaves the browser (it's kept in this site's localStorage so the chat can be
 * opened again from "Your chats" when /g is opened without a link).
 */
const getPass = (tag: string, signal: AbortSignal) =>
  fetch(`/api/guest/pass?t=${encodeURIComponent(tag)}`, { cache: "no-store", credentials: "same-origin", signal })
    .then((r) => (r.ok ? r.json() : null))
    .then((body: { pass?: unknown } | null) => body?.pass);

const HINT_KEY = "airvite.homeScreenHintDismissed";

/** iPhone/iPad Safari, not already opened from the Home Screen. */
function wantsHomeScreenHint(): boolean {
  try {
    if (localStorage.getItem(HINT_KEY)) return false;
    const ua = navigator.userAgent;
    const ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const safari = /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS/.test(ua);
    const standalone = (navigator as { standalone?: boolean }).standalone === true || matchMedia("(display-mode: standalone)").matches;
    return ios && safari && !standalone;
  } catch {
    return false;
  }
}

function ago(at: number): string {
  const mins = Math.round((Date.now() - at) / 60_000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return days === 1 ? "Yesterday" : `${days} days ago`;
  return new Date(at).toLocaleDateString();
}

export default function GuestHop() {
  const [say, setSay] = useState<string | null>("Joining…");
  const [chats, setChats] = useState<SavedChat[] | null>(null);
  const [hint, setHint] = useState(false);

  const hop = (hash: string) => {
    setSay("Joining…");
    void hopTo(hash, getPass).then((to) => {
      if (to) location.replace(to);
      else {
        setSay("This link isn't a guest invite. Scan the QR code again.");
        setChats(readChats());
      }
    });
  };

  useEffect(() => {
    const hash = location.hash;
    const chat = chatOf(hash, Date.now());
    if (chat) {
      writeChats(saveChat(readChats(), chat));
      hop(hash);
      return;
    }
    setSay(hash.replace(/^#/, "") ? "This link isn't a guest invite. Scan the QR code again." : null);
    setChats(readChats());
    setHint(wantsHomeScreenHint());
  }, []);

  const open = (chat: SavedChat) => {
    writeChats(saveChat(readChats(), { ...chat, lastOpened: Date.now() }));
    setChats(null);
    hop(hashOf(chat));
  };
  const remove = (g: string) => {
    writeChats(removeChat(readChats(), g));
    setChats((now) => (now ? removeChat(now, g) : now));
  };
  const dismissHint = () => {
    setHint(false);
    try {
      localStorage.setItem(HINT_KEY, "1");
    } catch {
      // Storage unavailable: the hint just shows again next time.
    }
  };

  if (!chats) {
    return (
      <main className="grid min-h-screen place-items-center p-6 text-center">
        <p className="text-muted-foreground">{say}</p>
      </main>
    );
  }

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col gap-6 px-4 py-10">
      {say && <p className="rounded-lg bg-muted px-4 py-3 text-sm text-foreground">{say}</p>}
      {hint && (
        <div className="flex items-start gap-3 rounded-lg bg-muted px-4 py-3 text-sm text-foreground">
          <p className="flex-1">
            Add AirVite to your Home Screen to keep your chats: tap Share, then Add to Home Screen.
          </p>
          <button type="button" onClick={dismissHint} className="font-medium text-foreground underline underline-offset-2">
            OK
          </button>
        </div>
      )}
      <section className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">Your chats</h1>
        {chats.length === 0 ? (
          <p className="text-muted-foreground">Scan the QR code on the device you want to chat with.</p>
        ) : (
          <ul className="-mx-2 flex flex-col">
            {chats.map((chat) => (
              <li key={chat.g} className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => open(chat)}
                  className="flex min-w-0 flex-1 flex-col items-start rounded-lg px-2 py-3 text-left active:opacity-70"
                >
                  <span className="w-full truncate font-medium">{chat.name}</span>
                  <span className="text-sm text-muted-foreground">{ago(chat.lastOpened)}</span>
                </button>
                <button type="button" onClick={() => remove(chat.g)} className="shrink-0 rounded-lg px-3 py-2 text-sm text-muted-foreground hover:text-foreground">
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
