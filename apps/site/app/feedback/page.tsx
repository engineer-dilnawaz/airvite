import type { Metadata } from "next";
import Link from "next/link";
import { FeedbackForm } from "@/components/landing/feedback-form";
import { SmallPage } from "@/components/landing/small-page";

export const metadata: Metadata = {
  title: "Send feedback: AirVite",
  description: "Report a problem, suggest an idea or say anything about AirVite.",
};

export default function Page() {
  return (
    <SmallPage>
      <div className="talk">
        <div className="lead-in" data-shape>
          <h1>Tell me what to fix.</h1>
          <p>Or what AirVite should do next. Pick what fits and add words if you want to. I read every one.</p>
          <p>Only your choices and words are sent. <Link href="/privacy#feedback">See the details</Link></p>
        </div>
        <FeedbackForm />
      </div>
    </SmallPage>
  );
}
