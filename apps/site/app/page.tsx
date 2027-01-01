import { Instrument_Sans, JetBrains_Mono, Unbounded } from "next/font/google";
import { Landing } from "@/components/landing/landing";
import "./landing.css";

const display = Unbounded({ subsets: ["latin"], weight: ["500", "700"], variable: "--font-unbounded" });
const body = Instrument_Sans({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-instrument" });
const mono = JetBrains_Mono({ subsets: ["latin"], weight: ["500"], variable: "--font-jetbrains" });

export default function Page() {
  return (
    <main className={`${display.variable} ${body.variable} ${mono.variable}`}>
      <Landing />
    </main>
  );
}
