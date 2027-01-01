"use client";

import { useEffect, useState } from "react";
import { AlertIcon, CloseIcon, SHEET_ITEM, SendIcon, Sheet } from "./ui";

type Problem = { id: string; message: string; detail: string };

/**
 * A problem the laptop app hit (its disk full, its history out of reach, something that went wrong in it), told here
 * as a sheet while this window shows, rather than in a system popup over it. Report sends it to AirVite's developer.
 * Only in the app on the host computer: a browser has nothing to tell it.
 */
export function ProblemSheet() {
  const [problem, setProblem] = useState<Problem | null>(null);
  const [report, setReport] = useState<"ready" | "sending" | "sent" | "failed">("ready");
  useEffect(() => {
    const problems = window.landrop?.problems;
    if (!problems) return;
    return problems.onShow((next) => {
      setProblem(next);
      setReport("ready");
    });
  }, []);
  if (!problem) return null;
  const close = () => setProblem(null);
  const send = async () => {
    setReport("sending");
    const sent = await window.landrop?.problems?.report(problem.id).catch(() => false);
    setReport(sent ? "sent" : "failed");
  };
  return (
    <Sheet labelledBy="problem-title" onClose={close}>
      <div className="flex items-start gap-3 px-6 pb-2 pt-1">
        <span className="mt-0.5 shrink-0 text-danger">
          <AlertIcon size={22} />
        </span>
        <h2 id="problem-title" className="text-[17px] font-medium [overflow-wrap:anywhere]">
          {problem.message}
        </h2>
      </div>
      <p className="whitespace-pre-line px-6 pb-3 text-[14.5px] leading-5 text-muted [overflow-wrap:anywhere]">{problem.detail}</p>
      <button onClick={send} disabled={report !== "ready"} className={`${SHEET_ITEM} disabled:opacity-60`}>
        <SendIcon size={20} />
        {report === "ready"
          ? "Report this problem"
          : report === "sending"
            ? "Sending…"
            : report === "sent"
              ? "Reported. Thanks, it's on its way to be fixed"
              : "Couldn't send it. Check the internet, then try next time"}
      </button>
      <button onClick={close} className={`${SHEET_ITEM} text-muted`} autoFocus>
        <CloseIcon size={20} />
        OK
      </button>
    </Sheet>
  );
}
