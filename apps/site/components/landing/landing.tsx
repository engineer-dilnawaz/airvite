import { Add } from "iconsax-react";
import { DownloadGrid } from "./downloads";
import { Features } from "./features";
import { Menu } from "./menu";
import { Motion } from "./motion";
import { Shapes } from "./shapes";
import { Splash } from "./splash";
import { Story } from "./story";

const QUESTIONS = [
  ["How do I set it up?", "Install it on one computer. Every other device scans its QR code, or opens the app on the same Wi‑Fi."],
  ["Does anything go to the internet?", "Your messages, files and calls never do. AirVite itself sends a small daily count, crash reports, feedback you write and, during the beta, a connection log. The privacy page lists every one."],
  ["Does it work on iPhone?", "Yes, in the browser. Scan the QR code and the chat opens, with no app to install."],
  ["What happens if the sender goes offline?", "Files come straight from the sender’s device, so a link pauses while that device is away and opens again when it is back on the Wi‑Fi."],
];

/** The landing page: a phone and a laptop chatting live, then the rest of the house, then a tour of the features and the downloads. */
export function Landing() {
  return (
    <div className="lp" id="top">
      <Splash />
      <Menu />
      <Motion />
      <Shapes />

      <div className="page">
      <Story />

      <Features />

      <section className="band" id="questions"><div className="wrap"><h2 data-shape>Before you ask.</h2><div>
        {QUESTIONS.map(([q, a], i) => <details key={q} open={i === 0}><summary>{q}<Add size={30} color="var(--lit)" aria-hidden="true" /></summary><p>{a}</p></details>)}
      </div></div></section>

      <section className="band" id="download"><div className="wrap">
        <div data-shape>
          <h2>Install it on one computer. Everyone else scans in.</h2>
          <p className="lead">Free, with no account.</p>
        </div>
        <DownloadGrid />
      </div></section>

      <footer><div className="wrap">
        <div className="foot"><span>Your chats and files stay on your Wi‑Fi.</span><span><a href="https://github.com/engineer-dilnawaz/airvite/releases">Try the beta</a><a href="/privacy">Privacy</a><a href="#top">Back to the top</a></span></div>
      </div></footer>
      </div>
    </div>
  );
}
