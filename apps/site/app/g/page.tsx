"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowRight2, CloseCircle, Export } from "iconsax-react";
import { Hop, SLOW_MS } from "@/components/landing/hop";
import { Shapes } from "@/components/landing/shapes";
import { SmallPage } from "@/components/landing/small-page";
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
  /** The chat being joined: its link, and its name when the link carries one. */
  const [going, setGoing] = useState<{ hash: string; name?: string; slow?: boolean } | null>(null);
  const [bad, setBad] = useState(false);
  const [chats, setChats] = useState<SavedChat[] | null>(null);
  const [hint, setHint] = useState(false);
  /** Counts the joins, so one left behind changes nothing when it ends. */
  const turn = useRef(0);

  const hop = (hash: string) => {
    const mine = ++turn.current;
    const name = new URLSearchParams(hash.replace(/^#/, "")).get("n")?.trim().slice(0, 60) || undefined;
    setGoing({ hash, name });
    void hopTo(hash, getPass).then((to) => {
      if (mine !== turn.current) return;
      if (to) {
        setTimeout(() => mine === turn.current && setGoing({ hash, name, slow: true }), SLOW_MS);
        location.replace(to);
      } else {
        setBad(true);
        setGoing(null);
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
    setBad(hash.replace(/^#/, "") !== "");
    setChats(readChats());
    setHint(wantsHomeScreenHint());
  }, []);

  const open = (chat: SavedChat) => {
    writeChats(saveChat(readChats(), { ...chat, lastOpened: Date.now() }));
    setBad(false);
    setChats(null);
    hop(hashOf(chat));
  };
  /** Gives up on a chat that doesn't answer. */
  const back = () => {
    turn.current++;
    window.stop();
    setGoing(null);
    setChats(readChats());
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

  if (going) {
    return (
      <SmallPage bare>
        {going.slow ? (
          <Hop state="slow" title={going.name ? `${going.name} isn’t answering` : "No answer yet"} text="Check that you’re on the same Wi‑Fi, and that AirVite is open on their device.">
            <button className="btn" type="button" onClick={() => hop(going.hash)}>Try again</button>
            <button className="btn quiet" type="button" onClick={back}>Your chats</button>
          </Hop>
        ) : (
          <Hop state="going" title={going.name ? `Joining ${going.name}` : "Joining the chat"} text="You’re going straight to their device, so stay on the same Wi‑Fi." />
        )}
      </SmallPage>
    );
  }
  if (!chats) return <SmallPage bare>{null}</SmallPage>;
  if (!chats.length) {
    return (
      <SmallPage bare>
        {bad
          ? <Hop state="bad" title="This invite doesn’t work" text="Scan the QR code on the other device again." />
          : <Hop state="slow" title="Scan to start a chat" text="Point your camera at the QR code on the device you want to chat with. Your chats are then kept here." />}
      </SmallPage>
    );
  }

  return (
    <SmallPage bare>
      <Shapes />
      <div className="mine-chats">
        <div className="say-it" data-shape>
          <h1>Your chats</h1>
          <p>Open one while you’re on the same Wi‑Fi.</p>
        </div>
        {bad && <div className="tell sq" data-bad role="alert"><span className="orb"><CloseCircle size={22} color="currentColor" variant="Bold" aria-hidden="true" /></span><p>That invite doesn’t work. Scan the QR code again.</p></div>}
        {hint && (
          <div className="tell sq">
            <span className="orb"><Export size={22} color="var(--lit)" aria-hidden="true" /></span>
            <p>To keep your chats, add AirVite to your Home Screen: tap Share, then Add to Home Screen.</p>
            <button type="button" onClick={dismissHint}>OK</button>
          </div>
        )}
        <ul className="chat-list">
          {chats.map((chat) => (
            <li key={chat.g} className="sq">
              <button type="button" className="go-in" onClick={() => open(chat)}>
                <span className="orb" aria-hidden="true">{[...chat.name][0].toUpperCase()}</span>
                <span className="min-w-0 flex-1"><b>{chat.name}</b><small>{ago(chat.lastOpened)}</small></span>
                <ArrowRight2 size={20} color="var(--soft)" aria-hidden="true" />
              </button>
              <button type="button" className="off" aria-label={`Remove ${chat.name}`} onClick={() => remove(chat.g)}>Remove</button>
            </li>
          ))}
        </ul>
      </div>
    </SmallPage>
  );
}
