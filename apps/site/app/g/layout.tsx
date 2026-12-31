import type { Metadata } from "next";
import type { ReactNode } from "react";

// Added to the Home Screen from /g, AirVite opens standalone at /g ("Your chats"); Home Screen apps keep their storage,
// which Safari otherwise clears after about 7 days without a visit.
export const metadata: Metadata = {
  manifest: "/g.webmanifest",
  appleWebApp: { capable: true, title: "AirVite", statusBarStyle: "default" },
};

export default function GuestLayout({ children }: { children: ReactNode }) {
  return children;
}
