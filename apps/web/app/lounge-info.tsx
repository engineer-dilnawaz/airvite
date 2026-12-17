"use client";

import { previewKind, type Message } from "@landrop/protocol";
import type { Mentionable } from "@landrop/protocol/mentions";
import { sharedIn } from "./chat-files";
import { SwitchRow } from "./settings";
import { Avatar, SHEET_ITEM, Sheet, WifiIcon } from "./ui";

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

/** The top of the Wi-Fi Lounge's info, above its media: its name, who's in it, what's in it, and its settings here. */
export function LoungeIntro({
  name,
  members,
  counts,
  hideEnded,
  onHideEnded,
  onRename,
  onMembers,
}: {
  name: string;
  members: number;
  counts: string;
  hideEnded: boolean;
  onHideEnded: (on: boolean) => void;
  onRename: () => void;
  onMembers: () => void;
}) {
  return (
    <>
      <div className="flex flex-col items-center px-6 pt-6 text-center">
        <span aria-hidden className="flex size-24 items-center justify-center rounded-full bg-accent-fill text-white">
          <WifiIcon size={44} />
        </span>
        <button onClick={onRename} className="mt-3 max-w-full rounded-lg px-2 hover:bg-hover" title="Rename chat">
          <h2 className="truncate text-[22px] font-medium">{name}</h2>
        </button>
        <button onClick={onMembers} className="mt-0.5 rounded-lg px-2 text-[15px] text-accent hover:bg-hover">
          {counted(members, "member")}
        </button>
        {counts && <p className="mt-1 text-[13.5px] text-muted">{counts}</p>}
      </div>
      <section aria-labelledby="lounge-settings-title" className="px-6 pb-4 pt-5">
        <h3 id="lounge-settings-title" className="text-[12px] font-semibold uppercase tracking-wide text-muted">
          Settings for this Lounge
        </h3>
        <SwitchRow
          label="Hide expired files"
          hint={
            hideEnded
              ? "Files that ended before you got them are hidden on this device. Turn off to see them again."
              : "Files that ended before you got them stay in the chat, marked as no longer shared."
          }
          checked={hideEnded}
          onChange={onHideEnded}
        />
      </section>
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
