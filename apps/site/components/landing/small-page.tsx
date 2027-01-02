import type { ReactNode } from "react";
import { Geologica } from "next/font/google";
import Link from "next/link";
import { Mark } from "./mark";
import { Shapes } from "./shapes";
import "../../app/landing.css";
import "../../app/pages.css";

const face = Geologica({ subsets: ["latin"], variable: "--font-face" });

/**
 * The frame of the pages beside the landing page: its doodles, header and footer.
 * `bare` is for guests on their way to a chat: only the name on top,
 * and its words change, so they bring their own <Shapes>.
 */
export function SmallPage({ bare, children }: { bare?: boolean; children: ReactNode }) {
  return (
    <main className={face.variable}>
      <div className={bare ? "lp small bare" : "lp small"} id="top">
        {!bare && <Shapes />}
        <header className="top"><nav data-solid={bare ? undefined : ""} aria-label="Main">
          <Link className="logo" href="/" aria-label="AirVite, home"><Mark /><span>AirVite</span></Link>
          {!bare && <div className="links"><Link className="get" href="/#download">Download</Link></div>}
        </nav></header>
        <div className="wrap">{children}</div>
        {!bare && <footer><div className="wrap"><div className="foot">
          <span>Your chats and files stay on your Wi‑Fi.</span>
          <span><Link href="/">Home</Link><Link href="/privacy">Privacy</Link><Link href="/feedback">Feedback</Link></span>
        </div></div></footer>}
      </div>
    </main>
  );
}
