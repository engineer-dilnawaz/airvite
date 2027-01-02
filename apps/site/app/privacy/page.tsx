import type { Metadata } from "next";
import Link from "next/link";
import { Activity, Call, Chart, ClipboardText, Folder2, Gallery, MessageText, Messages2, Microphone2, Warning2, type Icon } from "iconsax-react";
import { SmallPage } from "@/components/landing/small-page";

export const metadata: Metadata = {
  title: "Privacy: AirVite",
  description: "What stays on your Wi‑Fi, and every report AirVite sends over the internet.",
};

const STAYS: [string, Icon][] = [
  ["Messages", Messages2], ["Photos and films", Gallery], ["Files and folders", Folder2],
  ["Voice messages", Microphone2], ["What you say in calls", Call], ["Your clipboard", ClipboardText],
];

/**
 * Everything AirVite sends over the internet. Each has to match what the code sends: usage.ts and perf.ts, crash
 * reports in main.ts, the connection journals (lan-server journal.ts, Android Journal.kt), and the feedback forms.
 */
const SENDS: { id: string; name: string; when: string; Icon: Icon; text: string; has: [string, string][]; off: string }[] = [
  {
    id: "count", name: "A daily count", when: "Once a day, from a Mac or PC", Icon: Chart,
    text: "It shows whether AirVite is useful and how lightly it runs.",
    has: [
      ["A random number", "made on your computer the first time. It only tells one install from another, and the count keeps no list of them."],
      ["The version", "of AirVite, whether it’s a Mac or PC, and the kind of processor."],
      ["Totals for the day", "how many devices connected and of what kind, and how many messages and files were sent."],
      ["How AirVite ran", "the memory, processor and disk space it used, how long its window was open, and your computer’s memory."],
      ["Your country", "worked out by the website’s host from the request. Your internet address isn’t saved with the count."],
    ],
    off: "Untick Share Anonymous Usage Statistics in the AirVite menu. Nothing more is sent, and what was measured is deleted.",
  },
  {
    id: "crash", name: "A crash report", when: "When the Mac or PC app crashes", Icon: Warning2,
    text: "It points to the line of code that failed, so it can be fixed.",
    has: [
      ["The error", "and where in AirVite’s code it happened. Your home folder’s path is cut out."],
      ["The computer", "its model and system, the AirVite version, and how long it had been running."],
      ["The same random number", "as the daily count."],
    ],
    off: "The same menu item turns it off.",
  },
  {
    id: "connections", name: "A connection log", when: "During the beta, from every computer and Android phone", Icon: Activity,
    text: "When two devices lose each other, reading both sides is how the cause is found. This is the one report with names in it.",
    has: [
      ["Device names", "yours, the ones you pair with, and guests who join."],
      ["Your network", "the Wi‑Fi’s name, addresses on it, and whether a VPN, hotspot or mobile data is on."],
      ["What happened", "devices coming and going, how many messages were delivered, the number and size of files sent, who a call was with and how well it connected, and crashes of the Android app."],
      ["Never the content", "no message text, nothing inside your files, and nothing said in a call."],
    ],
    off: "It can’t be turned off during the beta. The logs are kept in AirVite’s project on GitHub, which anyone can open.",
  },
  {
    id: "feedback", name: "Feedback you write", when: "Only when you press Send", Icon: MessageText,
    text: "It goes to AirVite’s developer, from the app or the form on this website.",
    has: [
      ["Your message", "what it’s about, and your email if you add one."],
      ["The device details", "shown to you before you send: its kind, system, screen and language, and the AirVite version."],
      ["Developer mode issues", "if you turn that mode on and send one: your words, its log and your screenshots. These are kept on GitHub, open to anyone."],
    ],
    off: "Nothing is sent until you press Send.",
  },
];

const SITE: [string, string][] = [
  ["Visiting", "There’s no advertising or analytics on it. Vercel, the company that hosts it, handles each request."],
  ["Joining as a guest", "One cookie lets a device you’ve chatted with know you when you come back. The chat itself stays on the Wi‑Fi."],
];

export default function Page() {
  return (
    <SmallPage>
      <div className="lead-in" data-shape>
        <h1>Your chats stay on your Wi‑Fi.</h1>
        <p>Messages, files and calls go straight between your devices. AirVite itself sends four reports over the internet, and this page shows what’s in each.</p>
      </div>

      <section className="stays" aria-labelledby="stays">
        <h2 id="stays">Never sent to us</h2>
        <ul>{STAYS.map(([name, I]) => <li key={name}><I size={26} color="var(--lit)" aria-hidden="true" />{name}</li>)}</ul>
      </section>

      <div className="head" data-shape><h2>What we do receive</h2></div>
      {SENDS.map((s) => (
        <section key={s.id} className="sent" id={s.id} aria-labelledby={`${s.id}-name`}>
          <div>
            <s.Icon size={34} color="var(--lit)" variant="Bold" aria-hidden="true" />
            <h3 id={`${s.id}-name`}>{s.name}</h3>
            <p className="when">{s.when}</p>
            <p>{s.text}</p>
          </div>
          <div>
            <dl>{s.has.map(([what, how]) => <div key={what}><dt>{what}</dt><dd>{how}</dd></div>)}</dl>
            <p className="off">{s.off}</p>
          </div>
        </section>
      ))}

      <div className="head" data-shape><h2>This website</h2></div>
      <section className="sent" aria-label="This website">
        <dl className="two">{SITE.map(([what, how]) => <div key={what}><dt>{what}</dt><dd>{how}</dd></div>)}</dl>
      </section>

      <div className="ask" data-shape><p>Something unclear? <Link href="/feedback">Ask about it</Link>.</p></div>
    </SmallPage>
  );
}
