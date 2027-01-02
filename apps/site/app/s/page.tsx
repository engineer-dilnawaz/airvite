"use client";

import { useEffect, useState } from "react";
import { Hop, SLOW_MS } from "@/components/landing/hop";
import { SmallPage } from "@/components/landing/small-page";
import { hopTo } from "@/lib/guest-hop";

/**
 * A share link opens here, as a guest's QR opens /g: this browser's pass for the sender is fetched (about a second),
 * then the browser moves on to the sender's own page on the Wi-Fi. Only the sender's tag is sent here; the link's key
 * after `#` never leaves the browser. A sender on another Wi-Fi can't be reached at all, and an https page can't check
 * an http address first, so this says so while it hops, and what to check once it takes too long.
 */
export default function ShareHop() {
  const [state, setState] = useState<"going" | "slow" | "bad">("going");
  useEffect(() => {
    let slow: ReturnType<typeof setTimeout> | undefined;
    let left = false;
    void hopTo(
      location.hash,
      (tag, signal) =>
        fetch(`/api/guest/pass?t=${encodeURIComponent(tag)}`, { cache: "no-store", credentials: "same-origin", signal })
          .then((r) => (r.ok ? r.json() : null))
          .then((body: { pass?: unknown } | null) => body?.pass),
      undefined,
      true,
    ).then((to) => {
      if (left) return;
      if (!to) return setState("bad");
      slow = setTimeout(() => setState("slow"), SLOW_MS);
      location.replace(to);
    });
    return () => {
      left = true;
      clearTimeout(slow);
    };
  }, []);
  return (
    <SmallPage bare>
      {state === "going" && <Hop state="going" title="Opening your link" text="It comes straight from the sender’s device, so stay on the same Wi‑Fi." />}
      {state === "slow" && (
        <Hop state="slow" title="Can’t reach the sender yet" text="Check that you’re on the same Wi‑Fi as they are, and that AirVite is open on their device.">
          <button className="btn" type="button" onClick={() => location.reload()}>Try again</button>
        </Hop>
      )}
      {state === "bad" && <Hop state="bad" title="This link doesn’t work" text="Part of it may be missing. Ask the sender for the link again and open the whole of it." />}
    </SmallPage>
  );
}
