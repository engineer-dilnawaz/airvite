"use client";

import { useEffect, useState } from "react";
import { AlertIcon, CloseIcon, SHEET_ITEM, SendIcon, Sheet, StorageIcon } from "./ui";

type Problem = { id: string; message: string; detail: string };

/** What a tap on the disk-full pill says again; nothing to report, as it's this computer's disk, not a fault. */
const DISK_FULL: Problem = {
  id: "",
  message: "This computer's disk is full",
  detail:
    "AirVite keeps a little room free so your chats always save, so files wait to come until there's more. Everything saved before is safe.\n\nWhat to do: free up some space, for example by emptying the Trash or removing large downloads. Files that waited then come by themselves.",
};

/**
 * A problem the laptop app hit (its disk full, its history out of reach, something that went wrong in it), told here
 * as a sheet while this window shows, rather than in a system popup over it. Report sends it to AirVite's developer.
 * While the disk is too full to take more, a pill at the top as the phone's, until there's room again; a tap says what
 * to do. Only in the app on the host computer: a browser has nothing to tell it.
 */
export function ProblemSheet() {
  const [problem, setProblem] = useState<Problem | null>(null);
  const [report, setReport] = useState<"ready" | "sending" | "sent" | "failed">("ready");
  const [full, setFull] = useState(false);
  useEffect(() => {
    const problems = window.landrop?.problems;
    if (!problems) return;
    const stopFull = problems.onDiskFull?.(setFull);
    void problems.diskFull?.().then(setFull, () => {});
    const stop = problems.onShow((next) => {
      setProblem(next);
      setReport("ready");
    });
    return () => {
      stop();
      stopFull?.();
    };
  }, []);
  const pill = (
    <div
      aria-hidden={!full}
      className={`grid shrink-0 bg-bar transition-[grid-template-rows] duration-300 ease-out motion-reduce:transition-none ${full ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}
    >
      <div
        className={`min-h-0 overflow-hidden transition-opacity duration-300 ease-out motion-reduce:transition-none ${full ? "opacity-100" : "opacity-0"}`}
      >
        <div className="flex justify-center pt-[max(0.375rem,env(safe-area-inset-top))] pb-1">
          <button
            onClick={() => setProblem(DISK_FULL)}
            tabIndex={full ? 0 : -1}
            className="flex items-center gap-2.5 rounded-full bg-banner py-1.5 pl-1.5 pr-4 text-[13.5px] font-semibold leading-5 text-banner-ink"
          >
            <span className="flex size-[26px] shrink-0 items-center justify-center rounded-full bg-current/15">
              <StorageIcon size={15} />
            </span>
            Disk full · files wait for room
          </button>
        </div>
      </div>
    </div>
  );
  if (!problem) return pill;
  const close = () => setProblem(null);
  const send = async () => {
    setReport("sending");
    const sent = await window.landrop?.problems?.report(problem.id).catch(() => false);
    setReport(sent ? "sent" : "failed");
  };
  return (
    <>
      {pill}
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
        {problem.id && (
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
        )}
        <button onClick={close} className={`${SHEET_ITEM} text-muted`} autoFocus>
          <CloseIcon size={20} />
          OK
        </button>
      </Sheet>
    </>
  );
}
