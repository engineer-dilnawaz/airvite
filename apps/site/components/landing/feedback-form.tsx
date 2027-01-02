"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Brush2, ClipboardText, Danger, DocumentUpload, Export, Folder2, Import, Lamp, Message, MessageQuestion, Messages2, More, Repeat, RepeateOne, Scan, Send2, Shuffle, TickCircle, Timer1, Warning2, WifiSquare } from "iconsax-react";
import Link from "next/link";
import { Picker, Segments, type Option } from "./controls";

type Kind = "problem" | "idea" | "other";
// The values are the ones app/api/feedback takes.
const KINDS: Option<Kind>[] = [["problem", "Problem", Warning2], ["idea", "Idea", Lamp], ["other", "Other", Message]];
const TAGS: Option[] = [["wont-connect", "Won’t connect", WifiSquare], ["slow", "Too slow", Timer1], ["froze", "Froze or crashed", Danger], ["failed", "File didn’t arrive", DocumentUpload], ["confusing", "Confusing", MessageQuestion], ["looks-wrong", "Looks wrong", Brush2]];
const AREAS: Option[] = [["joining", "Joining or the QR code", Scan], ["sending", "Sending files", Export], ["chat", "Chat and messages", Messages2], ["clipboard", "Clipboard", ClipboardText], ["folders", "Folders", Folder2], ["install", "Installing or updating", Import], ["other", "Something else", More]];
const OFTEN: Option[] = [["always", "Every time", Repeat], ["sometimes", "Sometimes", Shuffle], ["once", "Just once", RepeateOne]];
const ASK: Record<Kind, [string, string]> = {
  problem: ["Anything else? (optional)", "What were you trying to do?"],
  idea: ["Your idea", "What would make AirVite better for you?"],
  other: ["Your message", "Anything you like"],
};

export function FeedbackForm() {
  const [kind, setKind] = useState<Kind>("problem");
  const [state, setState] = useState<"writing" | "sending" | "sent">("writing");
  const [error, setError] = useState("");
  const thanks = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (state !== "sent") return;
    thanks.current?.focus({ preventScroll: true });
    thanks.current?.scrollIntoView({ block: "center" });
  }, [state]);

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (state === "sending") return;
    const data = new FormData(e.currentTarget);
    const text = (key: string) => String(data.get(key) ?? "");
    const tags = data.getAll("tag");
    if (text("message").trim().length < 3 && !tags.length) return setError(kind === "problem" ? "Pick what happened or write a few words." : "Write a few words about it.");
    setError("");
    setState("sending");
    try {
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, area: text("area"), frequency: text("frequency") || undefined, tags, message: text("message"), email: text("email"), website: text("website"), source: "web" }),
      });
      if (res.ok) return setState("sent");
      const { message } = (await res.json().catch(() => ({}))) as { message?: string };
      setError(message ? `${message.replace(/\.$/, "")}.` : "That didn’t send. Try again.");
    } catch {
      setError("That didn’t send. Check your internet and try again.");
    }
    setState("writing");
  };

  if (state === "sent") return (
    <div className="ask-form thanks">
      <TickCircle size={56} color="var(--lit)" variant="Bold" aria-hidden="true" />
      <h2 ref={thanks} tabIndex={-1}>Thank you. It’s on its way to me.</h2>
      <Link className="btn" href="/">Back to AirVite</Link>
    </div>
  );

  const [label, hint] = ASK[kind];
  return (
    <form className="ask-form" onSubmit={submit}>
      <Segments name="kind" label="What is it?" options={KINDS} value={kind} onChange={(k) => { setKind(k); setError(""); }} />
      <div className="drops">
        {kind === "problem" && <Picker name="tag" label="What happened?" hint="Choose any that fit" many options={TAGS} />}
        <Picker name="area" label="Which part?" hint="Choose one" options={AREAS} />
        {kind === "problem" && <Picker name="frequency" label="How often?" hint="Choose one" options={OFTEN} />}
      </div>
      <label className="field"><b>{label}</b><textarea name="message" rows={5} maxLength={2000} placeholder={hint} /></label>
      <label className="field"><b>Email (optional)</b><input name="email" type="email" maxLength={120} autoComplete="email" placeholder="Only if you want a reply" /></label>
      {/* Hidden from people; only bots fill it in. */}
      <input className="trap" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" />
      <div className="send">
        <button className="btn" type="submit" disabled={state === "sending"}><Send2 size={22} color="currentColor" aria-hidden="true" />{state === "sending" ? "Sending…" : "Send feedback"}</button>
        <p role="alert">{error}</p>
      </div>
    </form>
  );
}
