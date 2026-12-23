"use client";

import { previewKind, type Message } from "@landrop/protocol";
import type { Mentionable } from "@landrop/protocol/mentions";
import { sharedIn } from "./chat-files";
import { CardSwitchRow, GroupLabel } from "./settings-kit";
import { Avatar, SHEET_ITEM, Sheet } from "./ui";

const counted = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? "" : "s"}`;

/** "1,000 messages · 30 photos · 40 videos · 15 files": what this device has of the Lounge, zero parts left out. */
export function loungeCounts(messages: Message[]): string {
  const { media, files } = sharedIn(messages);
  const videos = media.filter((m) => previewKind(m.attachment!) === "video").length;
  return [
    [messages.filter((m) => !m.deleted).length, "message"],
    [media.length - videos, "photo"],
    [videos, "video"],
    [files.length, "file"],
  ]
    .filter(([n]) => n)
    .map(([n, one]) => counted(n as number, one as string))
    .join(" · ");
}

/** In the Wi-Fi Lounge's info, under its name: who's in it, which opens them, and what this device has of it. */
export function LoungeAbout({ members, counts, onMembers }: { members: number; counts: string; onMembers: () => void }) {
  return (
    <>
      <button onClick={onMembers} className="px-2 py-0.5 text-[14px] font-semibold text-[#027eb5] transition-colors sq-10 hover:bg-hover dark:text-[#53bdeb]">
        {counted(members, "member")}
      </button>
      {counts && <p className="mt-1 text-[13.5px] text-muted">{counts}</p>}
    </>
  );
}

/** The end of the Wi-Fi Lounge's info: its settings on this device. */
export function LoungeSettings({ hideEnded, onHideEnded, expired }: { hideEnded: boolean; onHideEnded: (on: boolean) => void; expired: number }) {
  // How many it is, so it's clear what the switch does here; as the phones say it.
  const files = expired === 1 ? "1 expired file" : `${expired} expired files`;
  const hint = !expired
    ? "Files no longer shared, and never downloaded here, leave the Lounge on this computer. Everyone else still sees them."
    : hideEnded
      ? `${files} hidden on this computer. Everyone else still sees them.`
      : `${files} would leave the Lounge on this computer. Everyone else still sees them.`;
  return (
    <>
      <div className="pt-2">
        <GroupLabel>Settings for this Lounge</GroupLabel>
      </div>
      <div className="mx-4 overflow-hidden sq-24 bg-bar">
        <CardSwitchRow
          title="Hide expired files"
          hint={hint}
          checked={hideEnded}
          onChange={onHideEnded}
        />
      </div>
    </>
  );
}

/** Who's in the Lounge now: you, the other LANDrops on this Wi-Fi and the browsers connected here. Each opens their profile. */
export function LoungeMembersSheet({
  selfId,
  selfName,
  members,
  onOpen,
  onClose,
}: {
  selfId: string;
  selfName: string;
  members: Mentionable[];
  onOpen: (who: Mentionable) => void;
  onClose: () => void;
}) {
  const sorted = [...members].sort((a, b) => a.name.localeCompare(b.name));
  return (
    <Sheet labelledBy="lounge-members-title" onClose={onClose}>
      <div className="px-6 pt-3">
        <h2 id="lounge-members-title" className="text-[20px] font-semibold tracking-tight">
          In the Lounge now
        </h2>
        <p className="mt-0.5 text-[14px] text-muted">{counted(members.length + 1, "member")}</p>
      </div>
      <ul className="mt-3 max-h-[60dvh] overflow-y-auto" aria-label="Members">
        <li className="flex items-center gap-4 px-6 py-2.5">
          <Avatar name={selfName} seed={selfId} size="header" />
          <span className="min-w-0 flex-1 truncate text-[16px]">You</span>
        </li>
        {sorted.map((who) => (
          <li key={who.id}>
            <button onClick={() => onOpen(who)} className={`${SHEET_ITEM} !py-2.5`}>
              <Avatar name={who.name} seed={who.id} size="header" />
              <span className="min-w-0 flex-1 truncate text-[16px]">{who.name}</span>
            </button>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}
