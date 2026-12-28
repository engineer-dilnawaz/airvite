"use client";

import { useEffect, useState } from "react";
import { hopTo } from "@/lib/guest-hop";

/**
 * A guest's QR opens here: this browser's pass for the host is fetched (about a second), then the browser moves on to
 * the host's own page on the Wi-Fi. Without internet in time it moves on without the pass. Only the host tag is sent
 * here; the invite key after `#` never leaves the browser.
 */
export default function GuestHop() {
  const [say, setSay] = useState("Joining…");
  useEffect(() => {
    void hopTo(location.hash, (tag, signal) =>
      fetch(`/api/guest/pass?t=${encodeURIComponent(tag)}`, { cache: "no-store", credentials: "same-origin", signal })
        .then((r) => (r.ok ? r.json() : null))
        .then((body: { pass?: unknown } | null) => body?.pass),
    ).then((to) => {
      if (to) location.replace(to);
      else setSay("This link isn't a guest invite. Scan the QR code again.");
    });
  }, []);
  return (
    <main className="grid min-h-screen place-items-center p-6 text-center">
      <p className="text-muted-foreground">{say}</p>
    </main>
  );
}
