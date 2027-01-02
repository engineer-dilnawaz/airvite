"use client";

import { Fragment, useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { HeroDownload } from "./downloads";

/** One scroll chapter: its words hold still while the stage behind acts them out. */
function Chapter({ n, id, shot, children }: { n: number; id?: string; shot?: string; children: ReactNode }) {
  return (
    <section className={n === 0 ? "ch first" : "ch"} id={id} data-ch={n}>
      <div className="hold"><div className="wrap">
        <div className="say" data-shape>{children}</div>
        {/* Shown only where the 3D phone can't be. */}
        {shot && <div className={shot === "desk" ? "still desk" : "still"}><img src={`/shots/${shot}.webp`} alt="" loading="lazy" decoding="async" /></div>}
      </div></div>
    </section>
  );
}

/** Its turn in the hero's entrance. */
const at = (i: number) => ({ "--i": i }) as CSSProperties;

/** A headline whose words rise into place one after another once the splash has gone. */
const Rising = ({ children }: { children: string }) => (
  <>{children.split(" ").map((w, i) => <Fragment key={i}>{i > 0 && " "}<span className="in" style={{ "--i": i } as CSSProperties}>{w}</span></Fragment>)}</>
);

/** The story: a real conversation between a phone and a laptop, then its photos opened, shared with the house, and a call that outlives the internet. */
export function Story() {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const el = canvas.current;
    const root = el?.closest<HTMLElement>(".lp");
    if (!el || !root) return;
    let stop: (() => void) | undefined;
    let left = false;
    // three is big, so the words paint first and the devices follow.
    import("./stage.js").then(({ startStage }) => {
      if (!left) stop = startStage(el, root);
    }).catch((error) => {
      console.warn("3D stage unavailable", error);
      root.classList.add("nogl");
    });
    return () => {
      left = true;
      stop?.();
    };
  }, []);

  return (
    <div className="story" data-story>
      <div className="set"><canvas ref={canvas} className="stage" role="img" aria-label="A laptop and a phone running AirVite, chatting live. The phone sends four lake photos and a voice message, the laptop sends a 12 GB film, the phone plays it straight away, and the laptop stops sharing it." /></div>
      <Chapter n={0} shot="desk">
        <h1><Rising>You took the photos. Now everyone wants them.</Rising></h1>
        <p className="in" style={at(9)}>AirVite sends them straight to the phones and laptops around you, over your own Wi‑Fi.</p>
        <div className="in" style={at(11)}>
          <HeroDownload />
        </div>
        <small className="in" style={at(13)}>Free on Mac, Windows and Android. iPhones join from the browser.</small>
      </Chapter>
      <Chapter n={1} id="app" shot="stream">
        <h2>Drop them in the chat.</h2>
        <p>Photos, films, whole folders. They go from your device to theirs at full size, and nothing is uploaded on the way.</p>
      </Chapter>
      <Chapter n={2} shot="viewer">
        <h2>Open it straight away.</h2>
        <p>Stream a file and it plays from the sender’s phone. There’s no download to wait for, and it takes no space on yours.</p>
      </Chapter>
      <Chapter n={3} shot="desk">
        <h2>Now from your desk.</h2>
        <p>AirVite runs on Mac and Windows too. Drag a folder in from the desktop and it goes straight to their phone.</p>
      </Chapter>
      <Chapter n={4} shot="list">
        <h2>The whole house is here.</h2>
        <p>Devices on your Wi‑Fi show up by themselves. Guests scan a code and chat from their browser.</p>
      </Chapter>
      <Chapter n={5} shot="call">
        <h2>Internet down? Call the next room.</h2>
        <p>Chats, calls and files only need your Wi‑Fi, so they carry on when your provider doesn’t.</p>
      </Chapter>
    </div>
  );
}
