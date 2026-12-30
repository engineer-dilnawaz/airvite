"use client";

import { useEffect, useState } from "react";
import { hopTo } from "@/lib/guest-hop";

/**
 * A share link opens here, as a guest's QR opens /g: this browser's pass for the sender is fetched (about a second),
 * then the browser moves on to the sender's own page on the Wi-Fi. Only the sender's tag is sent here; the link's key
 * after `#` never leaves the browser. A sender on another Wi-Fi can't be reached at all, and an https page can't check
 * an http address first, so this says so while it hops.
 */
export default function ShareHop() {
  const [say, setSay] = useState("Opening the link…");
  useEffect(() => {
    void hopTo(
      location.hash,
      (tag, signal) =>
        fetch(`/api/guest/pass?t=${encodeURIComponent(tag)}`, { cache: "no-store", credentials: "same-origin", signal })
          .then((r) => (r.ok ? r.json() : null))
          .then((body: { pass?: unknown } | null) => body?.pass),
      undefined,
      true,
    ).then((to) => {
      if (to) location.replace(to);
      else setSay("This isn't an AirVite share link. Ask the sender for the link again.");
    });
  }, []);
  return (
    <main className="grid min-h-screen place-items-center p-6 text-center">
      <div className="flex max-w-sm flex-col gap-2">
        <p>{say}</p>
        <p className="text-sm text-muted-foreground">It opens only on the same Wi-Fi as the sender.</p>
      </div>
    </main>
  );
}
