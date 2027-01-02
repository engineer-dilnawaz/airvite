import type { Metadata } from "next";
import { Geologica } from "next/font/google";
import { Dashboard } from "@/components/dashboard/dashboard";
import "../landing.css";
import "../pages.css";

const face = Geologica({ subsets: ["latin"], variable: "--font-face" });

export const metadata: Metadata = { title: "AirVite dashboard", robots: { index: false, follow: false } };

export default function Page() {
  return (
    <main className={face.variable}>
      <Dashboard />
    </main>
  );
}
