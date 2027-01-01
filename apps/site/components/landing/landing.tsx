import type { CSSProperties } from "react";
import { DownloadGrid, HeroDownload } from "./downloads";
import { ScrollScenes } from "./scroll-scenes";

/** The landing page: pinned scroll scenes, the real app's screens, and what a share link looks like. */
export function Landing() {
  return (
    <div className="lp">
      <div className="topbar"><nav aria-label="Sections">
        <span className="logo"><span className="mark">AV</span>AirVite</span>
        <a className="tab" href="#drop">Drop</a><a className="tab" href="#scan">Scan</a><a className="tab" href="#share">Share</a><a className="tab" href="#features">Features</a><a className="tab" href="#room">Private</a><a className="tab" href="#sharepage">Share links</a>
        <a className="get" href="#download">Download</a>
      </nav></div>

      {/* 1 · Hero */}
      <section className="scene" data-scene style={{ "height": "190vh" } as CSSProperties}>
        <div className="stage"><div className="wrap grid2">
          <div>
            <div className="kicker">Free · Mac, Windows, Android</div>
            <h1 className="big" style={{ "marginTop": "14px" } as CSSProperties} data-lines><span className="ln"><span>Send anything.</span></span><span className="ln"><span>Skip the cloud.</span></span></h1>
            <p className="lede">Files of any size go straight across your Wi-Fi, from laptop to phone to laptop. Nothing is uploaded anywhere.</p>
            <div className="counter">
              <div><b data-count="36.4" data-unit=" GB">0.0 GB</b>moved across the room</div>
              <div><b>0 bytes</b>uploaded to anyone</div>
            </div>
            <div className="cta"><HeroDownload /><a className="btn ghost" href="#drop">See it move</a></div>
          </div>
          <div className="devices" aria-hidden><div className="glow"></div>
            <div className="rings"><i style={{ "--r": "40" } as CSSProperties}></i><i style={{ "--r": "70" } as CSSProperties}></i><i style={{ "--r": "100" } as CSSProperties}></i></div>
            <div className="laptop"><div className="lid"><div className="scr"><div className="bar"><span className="av" style={{ "background": "#86EFAC" } as CSSProperties}>S</span>Sara’s iPhone<span className="badge" style={{ "marginLeft": "auto" } as CSSProperties}>online</span></div>
              <div className="msgs"><div className="b">Can you send the trip video?</div><div className="b out">Sending the 4K one now</div></div></div></div><div className="base"></div></div>
            <div className="phone real"><div className="scr"><img src="/shots/chat.jpg" alt="" decoding="async" /></div></div>
            <div className="chip fly" data-vel><span className="ic">▶</span><span>Hunza trip.mov<small>36.4 GB · 4K</small></span></div>
          </div>
        </div></div>
      </section>

      {/* 2 · Drop it */}
      <section className="scene" id="drop" data-scene style={{ "height": "230vh" } as CSSProperties}>
        <div className="stage"><div className="wrap grid2">
          <div>
            <div className="kicker">Drop it</div>
            <h2 className="big" style={{ "marginTop": "14px" } as CSSProperties} data-lines><span className="ln"><span>Drop it.</span></span><span className="ln"><span>It plays.</span></span></h2>
            <p className="lede">A huge video starts playing on the phone while it’s still on the laptop. No waiting for a copy, no size limit.</p>
          </div>
          <div className="devices" aria-hidden><div className="glow"></div>
            <div className="laptop"><div className="lid"><div className="scr"><div className="bar">Downloads</div>
              <div className="msgs"><div className="b" style={{ "maxWidth": "100%", "display": "flex", "justifyContent": "space-between" } as CSSProperties}><span>Hunza trip.mov</span><span className="mono" style={{ "color": "var(--screen-mute)" } as CSSProperties}>36.4 GB</span></div></div></div></div><div className="base"></div></div>
            <div className="phone"><div className="scr"><div className="notch"></div>
              <div className="player"><div className="play"><span></span></div></div>
              <div className="meta"><span data-time>0:00</span><span>streaming · 0 MB copied</span></div></div></div>
            <div className="chip dropfile"><span className="ic">▶</span><span>Hunza trip.mov<small>36.4 GB</small></span></div>
          </div>
        </div></div>
      </section>

      {/* 3 · Scan it */}
      <section className="scene" id="scan" data-scene style={{ "height": "230vh" } as CSSProperties}>
        <div className="stage"><div className="wrap grid2">
          <div>
            <div className="kicker">Scan it</div>
            <h2 className="big" style={{ "marginTop": "14px" } as CSSProperties} data-lines><span className="ln"><span>Scan it.</span></span><span className="ln"><span>You’re in.</span></span></h2>
            <p className="lede">A friend scans your QR code and they’re chatting in their browser seconds later. No app, no account, no sign-up.</p>
          </div>
          <div className="devices" aria-hidden><div className="glow"></div>
            <div className="laptop"><div className="lid"><div className="scr" style={{ "display": "grid", "placeItems": "center" } as CSSProperties}><div className="qr" style={{ "position": "relative", "left": "auto", "top": "auto", "translate": "none", "width": "38%" } as CSSProperties}></div></div></div><div className="base"></div></div>
            <div className="phone"><div className="scr">
              <div className="cam"><div className="qr"></div><div className="scanline"></div></div>
              <div className="joined"><div className="notch"></div><div className="bar" style={{ "marginTop": "4px" } as CSSProperties}><span className="av" style={{ "background": "#FBBF77" } as CSSProperties}>D</span>Dilnawaz’s Mac</div>
                <div className="msgs"><div className="b step" style={{ "--at": ".5" } as CSSProperties}>Hi! You’re in 👋</div><div className="b out step" style={{ "--at": ".62" } as CSSProperties}>That was fast</div><div className="b step" style={{ "--at": ".74" } as CSSProperties}>Sending the photos</div><div className="b step" style={{ "--at": ".86", "display": "flex", "gap": "4px" } as CSSProperties}><span style={{ "width": "34px", "height": "34px", "borderRadius": "6px", "background": "#3B7A62" } as CSSProperties}></span><span style={{ "width": "34px", "height": "34px", "borderRadius": "6px", "background": "#6B5BA8" } as CSSProperties}></span></div></div></div>
            </div></div>
          </div>
        </div></div>
      </section>

      {/* 4 · Share it */}
      <section className="scene" id="share" data-scene style={{ "height": "250vh" } as CSSProperties}>
        <div className="stage"><div className="wrap grid2">
          <div>
            <div className="kicker">Share it</div>
            <h2 className="big" style={{ "marginTop": "14px" } as CSSProperties} data-lines><span className="ln"><span>Share it.</span></span><span className="ln"><span>You decide.</span></span></h2>
            <p className="lede">Make a link to photos, files and notes. Only the people you let in can open it, and it stops when you say.</p>
            <div className="legend"><span style={{ "--c": "var(--live)" } as CSSProperties}><i></i>Streaming</span><span style={{ "--c": "var(--offline)" } as CSSProperties}><i></i>Sender offline</span><span style={{ "--c": "var(--stopped)" } as CSSProperties}><i></i>Stopped</span></div>
          </div>
          <div className="linkcard" data-reveal>
            <header><span className="mark">AV</span>Hunza trip<span className="pill" style={{ "marginLeft": "auto" } as CSSProperties}>Ends in 3 h</span></header>
            <div className="tiles"><div className="tile step" style={{ "--at": ".05" } as CSSProperties}></div><div className="tile step" style={{ "--at": ".12" } as CSSProperties}></div><div className="tile step" style={{ "--at": ".19" } as CSSProperties}></div></div>
            <div className="notes">
              <div className="note step" style={{ "--at": ".26" } as CSSProperties}><code>.md</code>Packing list</div>
              <div className="note step" style={{ "--at": ".33" } as CSSProperties}><code>.json</code>Hotel booking</div>
            </div>
            <div className="states" aria-label="Stream state">
              <div className="state s-live"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="2"/><path d="M8 8a5.6 5.6 0 0 0 0 8M16 8a5.6 5.6 0 0 1 0 8M5 5a10 10 0 0 0 0 14M19 5a10 10 0 0 1 0 14"/></svg><span className="lbl">Stream · 3 photos, 2 notes</span></div>
              <div className="state s-off"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="2"/><path d="M8 8a5.6 5.6 0 0 0 0 8M16 8a5.6 5.6 0 0 1 0 8M5 5a10 10 0 0 0 0 14M19 5a10 10 0 0 1 0 14"/></svg><span className="lbl">Stream · offline</span></div>
              <div className="state s-stop"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="2"/><path d="M8 8a5.6 5.6 0 0 0 0 8M16 8a5.6 5.6 0 0 1 0 8M5 5a10 10 0 0 0 0 14M19 5a10 10 0 0 1 0 14"/></svg><span className="lbl">Stream · stopped</span></div>
            </div>
          </div>
        </div></div>
      </section>

      <section className="feat" id="features"><div className="wrap">
        <div className="kicker">The real app</div>
        <h2 style={{ "fontSize": "clamp(34px,5.4vw,72px)", "marginTop": "14px" } as CSSProperties} data-lines><span className="ln"><span>Everything you’d expect</span></span><span className="ln"><span>from a messenger. Offline.</span></span></h2>
        <div className="bento">
          <article className="bcard b-chat" data-reveal style={{ "--d": 0 } as CSSProperties}><div className="copy">
            <h3>Chats that feel like home</h3>
            <p>Albums, replies, reactions, voice notes and full-quality video, with every private chat sealed end to end.</p>
            <div className="tags"><span>Albums</span><span>Replies</span><span>Reactions</span><span>Voice notes</span><span>Sealed</span></div></div>
            <div className="shot"><div className="ph" data-vel><img alt="A chat with Sara's iPhone: a missed call, a 4 minute voice call, a lake photo album and a reply" src="/shots/chat.jpg" loading="lazy" decoding="async" /></div></div></article>
          <article className="bcard b-call" data-reveal style={{ "--d": 1 } as CSSProperties}>
            <h3>Voice calls over Wi-Fi</h3>
            <p>Call a paired phone in the next room. Clear sound, no internet, no minutes.</p>
            <div className="tags"><span>No internet</span><span>Lock screen</span></div>
            <div className="shot"><div className="ph" data-vel><img alt="An active voice call with Speaker, Mute and End" src="/shots/call.jpg" loading="lazy" decoding="async" /></div></div></article>
          <article className="bcard b-lounge" data-reveal style={{ "--d": 2 } as CSSProperties}>
            <h3>The Wi-Fi Lounge</h3>
            <p>One room for everyone on this Wi-Fi. Ask, share, sort out lunch.</p>
            <div className="tags"><span>Everyone here</span><span>Photos</span></div>
            <div className="shot"><div className="ph" data-vel><img alt="The Wi-Fi Lounge with messages from four devices and a pizza photo" src="/shots/lounge.jpg" loading="lazy" decoding="async" /></div></div></article>
          <article className="bcard b-devices" data-reveal style={{ "--d": 3 } as CSSProperties}>
            <h3>Every device, found</h3>
            <p>See who’s here right now. If something won’t connect, one tap finds out why.</p>
            <div className="tags"><span>Online now</span><span>Restore connection</span></div>
            <div className="shot"><div className="ph" data-vel><img alt="Devices: four online, three offline, with Restore connection" src="/shots/devices.jpg" loading="lazy" decoding="async" /></div></div></article>
          <article className="bcard b-list" data-reveal style={{ "--d": 4 } as CSSProperties}><div className="copy">
            <h3>Pinned, unread, private, groups</h3>
            <p>Your chats the way you already know them, on the phone and the laptop alike.</p>
            <div className="tags"><span>Android</span><span>Mac</span><span>Windows</span><span>Any browser</span></div></div>
            <img alt="The chat list with search, filters and two pinned chats" src="/shots/chats.jpg" loading="lazy" decoding="async" /></article>
        </div>
      </div></section>

      {/* 5 · Nothing leaves the room */}
      <section className="scene flip" id="room" data-scene style={{ "height": "200vh" } as CSSProperties}>
        <div className="stage"><div className="room" aria-hidden><i style={{ "--k": "0" } as CSSProperties}></i><i style={{ "--k": "1" } as CSSProperties}></i><i style={{ "--k": "2" } as CSSProperties}></i><i style={{ "--k": "3" } as CSSProperties}></i></div>
          <div className="wrap" style={{ "position": "relative" } as CSSProperties}>
            <h2 className="big" data-lines><span className="ln"><span>Nothing leaves</span></span><span className="ln"><span>the room.</span></span></h2>
            <div className="facts">
              <div className="fact" data-reveal style={{ "--d": 0 } as CSSProperties}><b>Sealed end to end</b><p>Private chats and files are locked so only the two devices can open them.</p></div>
              <div className="fact" data-reveal style={{ "--d": 1 } as CSSProperties}><b>No accounts</b><p>No sign-up, no email, no phone number. Your device’s name is enough.</p></div>
              <div className="fact" data-reveal style={{ "--d": 2 } as CSSProperties}><b>No internet needed</b><p>It all moves over your own Wi-Fi, even when the internet is down.</p></div>
            </div>
          </div>
        </div>
      </section>

      {/* Share link page */}
      <section className="share-sec" id="sharepage"><div className="wrap share-grid">
        <div>
          <div className="kicker">Share links · what your friends see</div>
          <h2 style={{ "fontSize": "clamp(34px,5vw,64px)", "marginTop": "14px" } as CSSProperties} data-lines><span className="ln"><span>Personal, quick,</span></span><span className="ln"><span>and light.</span></span></h2>
          <div className="why">
            <div><span className="n">01</span><span><b>Who and what, first.</b> The sender’s face and “shared 12 files with you” in big type, with the link’s state and when it ends.</span></div>
            <div><span className="n">02</span><span><b>Pictures lead.</b> The first photos and videos as a mosaic instead of a list.</span></div>
            <div><span className="n">03</span><span><b>Notes read properly.</b> Markdown formatted, JSON tidied and coloured.</span></div>
            <div><span className="n">04</span><span><b>One button to save everything,</b> always in reach at the bottom, with the total size.</span></div>
            <div><span className="n">05</span><span><b>Served by your device over the Wi-Fi,</b> so it opens fast, even with no internet.</span></div>
          </div>
        </div>
        <div className="device" data-reveal><div className="sp" tabIndex={0} aria-label="Share link page preview, scrollable">
          <div className="sp-head">
            <div className="sp-from"><span className="av">D</span><span>Dilnawaz’s Mac · on this Wi-Fi</span></div>
            <h3>Dilnawaz shared 12 files with you</h3>
            <div className="sp-chips">
              <span className="sp-chip"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><circle cx="12" cy="12" r="2"/><path d="M8 8a5.6 5.6 0 0 0 0 8M16 8a5.6 5.6 0 0 1 0 8"/></svg>Live</span>
              <span className="sp-chip">Ends in 3 h</span><span className="sp-chip">2.1 GB</span>
            </div>
          </div>
          <div className="mosaic"><div><span className="dur">1:42</span></div><div></div><div>+7</div></div>
          <div className="sp-sec"><h4>Notes</h4>
            <div className="card md"><div className="top"><b>Packing list.md</b><span>1 KB</span></div><h5>Hunza, 3 days</h5><ul><li>Warm jacket and gloves</li><li>Power bank, cables</li><li>Snacks for the drive</li></ul></div>
            <div className="card"><div className="top"><b>Hotel booking.json</b><span>412 B</span></div>
            <div className="json">
              {"{\n  "}<span className="k">&quot;hotel&quot;</span>: <span className="s">&quot;Eagle&apos;s Nest&quot;</span>
              {",\n  "}<span className="k">&quot;nights&quot;</span>: <span className="n">2</span>
              {",\n  "}<span className="k">&quot;checkIn&quot;</span>: <span className="s">&quot;2027-01-04&quot;</span>
              {"\n}"}
            </div></div>
          </div>
          <div className="sp-sec"><h4>Files</h4>
            <div className="row"><span className="fi">PDF</span><span className="t"><b>Itinerary.pdf</b><small>840 KB</small></span><span className="sv">↓</span></div>
            <div className="row"><span className="fi">MOV</span><span className="t"><b>Drone shot over the lake.mov</b><small>Video · 3:10 · 1.4 GB</small></span><span className="sv">↓</span></div>
            <div className="row stopped"><span className="fi">ZIP</span><span className="t"><b>Raw photos.zip</b><small>Stopped by the sender</small></span></div>
          </div>
          <div className="sp-foot">Sent with AirVite, straight over this Wi-Fi.<br /><a href="#download">Get AirVite</a></div>
          <div className="saveall">Save all<span>12 files · 2.1 GB</span></div>
        </div></div>
      </div></section>

      <section className="states-sec"><div className="wrap">
        <div className="kicker">Public and private links</div>
        <h2 style={{ "fontSize": "clamp(30px,4.4vw,56px)", "marginTop": "14px" } as CSSProperties} data-lines><span className="ln"><span>Open to the room,</span></span><span className="ln"><span>or only who you let in.</span></span></h2>
        <div className="flow">
          <figure data-reveal><div className="mini"><div className="in">
            <span className="tag">Public · anyone on this Wi-Fi</span>
            <h3>Studio MacBook shared 8 photos</h3>
            <div className="minimosaic"><div></div><div></div><div></div></div>
            <p>Opens at once for everyone on the same Wi-Fi. Nothing to type.</p>
            <div className="grow"></div><div className="go">Save all · 64 MB</div>
          </div></div><figcaption><b>Public link</b>Straight in: the files, the sender and one button to save.</figcaption></figure>

          <figure data-reveal><div className="mini"><div className="in">
            <div className="lock"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="5" y="11" width="14" height="10" rx="3"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg></div>
            <h3>Dilnawaz shared a private link with you</h3>
            <p>Say who you are. Dilnawaz decides whether it opens.</p>
            <div className="field">Sara<span>your name</span></div>
            <div className="grow"></div><div className="go">Ask to open</div>
          </div></div><figcaption><b>Private · 1. Ask</b>The visitor gives a name; nothing of the link shows yet.</figcaption></figure>

          <figure data-reveal><div className="mini"><div className="in">
            <div className="wait"><i></i><i></i><i></i><span className="av">D</span></div>
            <h3 style={{ "textAlign": "center" } as CSSProperties}>Waiting for Dilnawaz to let you in…</h3>
            <p style={{ "textAlign": "center" } as CSSProperties}>Keep this page open. It opens the moment they answer.</p>
            <div className="grow"></div><div className="go dim">Asked as Sara</div>
          </div></div><figcaption><b>Private · 2. Waiting</b>A calm pulse on the sender’s face while they decide.</figcaption></figure>

          <figure data-reveal><div className="mini"><div className="in">
            <span className="tag" style={{ "--c": "#6EE7B7" } as CSSProperties}>Private · let in as Sara</span>
            <h3>Dilnawaz shared 12 files with you</h3>
            <div className="minimosaic"><div></div><div></div><div></div></div>
            <p>Same page as a public link, marked private, for this browser only.</p>
            <div className="grow"></div><div className="go">Save all · 2.1 GB</div>
          </div></div><figcaption><b>Private · 3. Open</b>Once allowed, the full page, and it stays open on this browser.</figcaption></figure>

          <figure data-reveal><div className="mini blur"><div className="in">
            <span className="tag" style={{ "--c": "#93A1AA" } as CSSProperties}>Sender offline</span>
            <h3>Dilnawaz’s Mac isn’t on this Wi-Fi right now</h3>
            <div className="minimosaic"><div></div><div></div><div></div></div>
            <p>The files come straight from their device, so they open again when it’s back.</p>
            <div className="grow"></div><div className="go dim">Try again</div>
          </div></div><figcaption><b>Sender offline</b>Grey, with the reason, never a blank page.</figcaption></figure>

          <figure data-reveal><div className="mini blur"><div className="in">
            <span className="tag" style={{ "--c": "#F87171" } as CSSProperties}>Stopped</span>
            <h3>Dilnawaz stopped sharing this link</h3>
            <div className="minimosaic"><div></div><div></div><div></div></div>
            <p>Ask them for a new link if you still need these files.</p>
            <div className="grow"></div><div className="go dim">Get AirVite</div>
          </div></div><figcaption><b>Stopped or ended</b>Red, plain words, and a way forward.</figcaption></figure>
        </div>
      </div></section>
      {/* 6 · Closing */}
      <section className="close" id="download"><div className="wrap">
        <h2 style={{ "fontSize": "clamp(36px,6vw,76px)" } as CSSProperties} data-lines><span className="ln"><span>Get it on every</span></span><span className="ln"><span>device in the room.</span></span></h2>
        <DownloadGrid />
        <details><summary>How do I set it up?</summary><p>Install it on one computer. Every other device scans its QR code or opens the app on the same Wi-Fi.</p></details>
        <details><summary>Does anything go to the internet?</summary><p>Only an anonymous daily count of installs and anything you send as feedback. Your messages and files never do.</p></details>
        <p style={{ "color": "var(--muted)", "marginTop": "22px", "fontSize": "14px" } as CSSProperties}>Want the next version early? <a href="https://github.com/engineer-dilnawaz/airvite/releases">Try the beta</a>.</p>
        <div className="wordmark" aria-hidden>AirVite</div>
      </div></section>

      <ScrollScenes />
    </div>
  );
}
