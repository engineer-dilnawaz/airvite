import { Geologica } from "next/font/google";
import { Landing } from "@/components/landing/landing";
import "./landing.css";

const face = Geologica({ subsets: ["latin"], variable: "--font-face" });

export default function Page() {
  return (
    <main className={face.variable}>
      <Landing />
    </main>
  );
}
