"use client";

import { EmptyState } from "./empty-state";
import { useState } from "react";
import { MAX_GROUP_NAME_LENGTH, type Group } from "@landrop/protocol";
import { ChatAvatar } from "./chat-list";
import { Avatar, BackIcon, CloseIcon, EditIcon, FILLED_BUTTON, ICON_BUTTON, PickMark, PlusIcon, SHEET_ITEM, SearchIcon, Sheet, TEXT_BUTTON } from "./ui";
import { DEFAULT_GROUP_ICON, GROUP_ICONS, GroupIconArt, groupIcon, iconForName, type GroupIconId } from "./group-icons";

/** A phone or computer to pick: every browser on it joins together, so the group shows wherever it's opened. */
export interface Contact {
  key: string;
  name: string;
  deviceIds: string[];
  online: boolean;
  status: string;
  /** A device paired with this computer: it goes in groups of paired devices, which their members keep end-to-end. */
  paired?: boolean;
  /** A paired device that refused a group's news (an older AirVite): shown, but not picked. */
  cantJoin?: boolean;
}

const FIELD =
  "w-full rounded-lg bg-field px-3 py-2 text-[16px] outline-none select-text [-webkit-user-select:text]";

/**
 * A new group in two steps: pick its devices, then give it an icon and a name, with a preview of how it will look
 * in the chat list. Adding devices to a group is the first step alone.
 */
export function GroupMembersSheet({
  mode,
  contacts,
  onSubmit,
  onClose,
}: {
  mode: "create" | "add";
  contacts: Contact[];
  onSubmit: (deviceIds: string[], name: string, icon?: GroupIconId) => Promise<void>;
  onClose: () => void;
}) {
  const [step, setStep] = useState<"members" | "details">("members");
  const [picked, setPicked] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [name, setName] = useState("");
  /** The icon chosen by hand; until then, the one the name suggests. */
  const [chosenIcon, setChosenIcon] = useState<GroupIconId>();
  const [busy, setBusy] = useState(false);
  const toggle = (key: string) => setPicked((p) => (p.includes(key) ? p.filter((k) => k !== key) : [...p, key]));

  const pickedContacts = picked.map((k) => contacts.find((c) => c.key === k)!).filter(Boolean);
  // Paired devices and browsers can't share a group: the first one picked decides which kind it is.
  const mixed = contacts.some((c) => c.paired) && contacts.some((c) => !c.paired);
  const otherKind = (c: Contact) => pickedContacts.length > 0 && !!c.paired !== !!pickedContacts[0].paired;
  // With no name typed, the group is named after who's in it, like WhatsApp's "Sam, Alex and you".
  const fallbackName = fallbackGroupName(pickedContacts.map((c) => c.name));
  const finalName = name.trim() || fallbackName;
  const icon = chosenIcon ?? iconForName(finalName) ?? DEFAULT_GROUP_ICON;
  // Online first, then by name; the search narrows by name.
  const q = query.trim().toLowerCase();
  const shown = contacts
    .filter((c) => !q || c.name.toLowerCase().includes(q))
    .sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name));

  async function submit() {
    if (busy || picked.length === 0) return;
    setBusy(true);
    const ids = pickedContacts.flatMap((c) => c.deviceIds);
    await onSubmit(ids, finalName, mode === "create" ? icon : undefined).finally(() => setBusy(false));
  }

  return (
    <Sheet labelledBy="group-members-title" onClose={onClose} className="flex flex-col md:max-w-lg">
      {step === "members" ? (
        <>
          <div className="px-6 pt-3">
            <h2 id="group-members-title" className="text-[20px] font-semibold tracking-tight">
              {mode === "create" ? "New group" : "Add devices"}
            </h2>
            <p className="mt-0.5 text-[14px] text-muted">
              {mode === "create"
                ? picked.length
                  ? `${picked.length} of ${contacts.length} picked`
                  : "Pick who's in it. Only they see what's shared."
                : "They'll see messages from now on, not what was shared before."}
            </p>
            {mode === "create" && mixed && (
              <p className="mt-1 text-[13px] text-muted">
                A group is either your paired devices, sealed end to end between each two, or browsers on this Wi-Fi, which this computer passes messages between.
              </p>
            )}
          </div>

          {picked.length > 0 && (
            <ul className="flex shrink-0 gap-3 overflow-x-auto px-6 pb-1 pt-4 [scrollbar-width:none]" aria-label="Picked">
              {pickedContacts.map((c) => (
                <li key={c.key} className="pop-in shrink-0">
                  <button type="button" onClick={() => toggle(c.key)} className="group flex w-14 flex-col items-center gap-1" aria-label={`Take out ${c.name}`}>
                    <span className="relative">
                      <Avatar name={c.name} seed={c.deviceIds[0]} size="header" />
                      <span className="absolute -bottom-0.5 -right-1 flex size-5 items-center justify-center rounded-full bg-panel">
                        <span className="flex size-4 items-center justify-center rounded-full bg-muted text-panel transition-colors group-hover:bg-danger">
                          <CloseIcon size={10} />
                        </span>
                      </span>
                    </span>
                    <span className="w-full truncate text-center text-[12px] text-muted">{c.name}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          {contacts.length > 6 && (
            <label className="mx-6 mt-4 flex h-10 shrink-0 items-center gap-2.5 rounded-xl bg-field px-3 text-muted transition-colors focus-within:bg-hover">
              <SearchIcon size={18} />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search devices"
                aria-label="Search devices"
                className="min-w-0 flex-1 bg-transparent text-[15px] text-foreground outline-none placeholder:text-muted"
              />
            </label>
          )}

          <ul className="mt-3 min-h-0 flex-1 overflow-y-auto md:max-h-[45dvh]" aria-label="Devices">
            {shown.map((c, i) => {
              const on = picked.includes(c.key);
              return (
                <li key={c.key}>
                  {(i === 0 || shown[i - 1].online !== c.online) && (
                    <p className="px-6 pb-1 pt-2 text-[12px] font-semibold uppercase tracking-wide text-muted">{c.online ? "Online" : "Offline"}</p>
                  )}
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={on}
                    disabled={otherKind(c) || c.cantJoin}
                    onClick={() => toggle(c.key)}
                    className={`flex w-full items-center gap-4 px-6 py-2.5 text-left transition-colors disabled:opacity-40 ${on ? "bg-chip-on/50" : "enabled:hover:bg-hover"}`}
                  >
                    <ChatAvatar chat={{ id: c.key, title: c.name, kind: "private", online: c.online }} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[16px]">{c.name}</span>
                      <span className="block truncate text-[13px] text-muted">{c.cantJoin ? "Can't join groups yet" : mixed && c.paired ? `Paired · ${c.status}` : c.status}</span>
                    </span>
                    <PickMark on={on} />
                  </button>
                </li>
              );
            })}
            {contacts.length > 0 && shown.length === 0 && <li className="px-6 py-10 text-center text-[14px] text-muted">No devices match “{query.trim()}”.</li>}
            {contacts.length === 0 && (
              <li>
                {mode === "create" ? (
                  <EmptyState kind="devices" title="No other devices yet">
                    Add one with the QR code first.
                  </EmptyState>
                ) : (
                  <EmptyState kind="groups" title="Everyone’s already here">
                    Every device that has joined is already in this group.
                  </EmptyState>
                )}
              </li>
            )}
          </ul>
          <div className="mt-2 flex shrink-0 justify-end gap-2 px-6 pt-2">
            <button type="button" onClick={onClose} className={TEXT_BUTTON}>
              Cancel
            </button>
            {mode === "create" ? (
              <button type="button" disabled={picked.length === 0} onClick={() => setStep("details")} className={FILLED_BUTTON}>
                Next
              </button>
            ) : (
              <button type="button" disabled={picked.length === 0 || busy} onClick={() => void submit()} className={FILLED_BUTTON}>
                {`Add${picked.length ? ` ${picked.length}` : ""}`}
              </button>
            )}
          </div>
        </>
      ) : (
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div className="flex items-center gap-1 px-3 pt-1">
            <button type="button" onClick={() => setStep("members")} className={ICON_BUTTON} aria-label="Back to picking devices" title="Back">
              <BackIcon />
            </button>
            <h2 id="group-members-title" className="text-[20px] font-semibold tracking-tight">
              Name and icon
            </h2>
          </div>

          <div className="flex items-center gap-4 px-6 pt-4">
            <span key={icon} className="pop-in shrink-0">
              <GroupIconArt id={icon} className="size-20 rounded-full" />
            </span>
            <div className="min-w-0 flex-1">
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={MAX_GROUP_NAME_LENGTH}
                placeholder={fallbackName}
                aria-label="Group name"
                autoFocus
                className={FIELD}
              />
              <p className="mt-1.5 truncate px-1 text-[13px] text-muted">
                You and {pickedContacts.length === 1 ? pickedContacts[0].name : `${pickedContacts.length} devices`}
              </p>
            </div>
          </div>

          <p className="px-6 pb-2 pt-5 text-[12px] font-semibold uppercase tracking-wide text-muted">
            Icon{!chosenIcon && iconForName(finalName) ? " · suggested from the name" : ""}
          </p>
          <div className="grid min-h-0 grid-cols-6 gap-1.5 overflow-y-auto px-5 pb-1 md:max-h-[34dvh]" role="radiogroup" aria-label="Icon">
            {GROUP_ICONS.map((g) => (
              <button
                key={g.id}
                type="button"
                role="radio"
                aria-checked={icon === g.id}
                aria-label={g.label}
                title={g.label}
                onClick={() => setChosenIcon(g.id)}
                className={`aspect-square rounded-2xl p-1 transition-all duration-200 hover:scale-105 active:scale-95 ${icon === g.id ? "bg-chip-on" : "hover:bg-hover"}`}
              >
                <GroupIconArt id={g.id} className="size-full rounded-full" />
              </button>
            ))}
          </div>

          <div className="mt-2 flex shrink-0 justify-end gap-2 px-6 pt-2">
            <button type="button" onClick={onClose} className={TEXT_BUTTON}>
              Cancel
            </button>
            <button type="submit" disabled={busy} className={FILLED_BUTTON}>
              {busy ? "Creating…" : "Create group"}
            </button>
          </div>
        </form>
      )}
    </Sheet>
  );
}

/** "Sam", "Sam and you", "Sam, Alex and you", "Sam, Alex and 3 more". */
function fallbackGroupName(names: string[]): string {
  const first = (n: string) => n.split(/\s|·/)[0];
  const short = names.map(first);
  const name = names.length > 2 ? `${short[0]}, ${short[1]} and ${names.length - 2} more` : short.length ? `${short.join(", ")} and you` : "New group";
  return name.slice(0, MAX_GROUP_NAME_LENGTH);
}

/** A group's name and members, like WhatsApp's group info. */
export function GroupInfoSheet({
  group,
  selfId,
  nameOf,
  isOnline,
  canAdd,
  left,
  onRename,
  onIcon,
  onAdd,
  onLeave,
  onClose,
}: {
  group: Group;
  selfId?: string;
  nameOf: (id: string) => string;
  isOnline: (id: string) => boolean;
  /** False when every device that has joined is already in it. */
  canAdd: boolean;
  /** This computer left it: only to look at. */
  left?: boolean;
  onRename: (name: string) => Promise<void>;
  onIcon: (icon: GroupIconId) => Promise<void>;
  onAdd: () => void;
  onLeave: () => void;
  onClose: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(group.name);
  const [choosingIcon, setChoosingIcon] = useState(false);
  // You first, then online devices, then by name.
  const members = [...group.members].sort(
    (a, b) =>
      Number(b === selfId) - Number(a === selfId) || Number(isOnline(b)) - Number(isOnline(a)) || nameOf(a).localeCompare(nameOf(b)),
  );

  return (
    <Sheet labelledBy="group-info-title" onClose={onClose}>
      <div className="flex flex-col items-center px-6 pt-3 text-center">
        <button
          onClick={() => setChoosingIcon((c) => !c)}
          disabled={left}
          aria-expanded={choosingIcon}
          aria-label="Change the group's icon"
          title="Change icon"
          className="relative rounded-full transition-transform hover:scale-105 active:scale-95"
        >
          <span key={group.icon} className="pop-in block">
            <GroupIconArt id={group.icon} className="size-24 rounded-full" />
          </span>
          <span className={`absolute -bottom-0.5 -right-0.5 size-8 ${left ? "hidden" : "flex"} items-center justify-center rounded-full bg-panel`}>
            <span className="flex size-6.5 items-center justify-center rounded-full bg-accent-fill text-white">
              <EditIcon size={14} />
            </span>
          </span>
        </button>
        {choosingIcon && (
          <div className="pop-in mt-4 grid w-full grid-cols-6 gap-1.5" role="radiogroup" aria-label="Icon">
            {GROUP_ICONS.map((g) => (
              <button
                key={g.id}
                role="radio"
                aria-checked={groupIcon(group.icon).id === g.id}
                aria-label={g.label}
                title={g.label}
                onClick={() => {
                  setChoosingIcon(false);
                  if (g.id !== group.icon) void onIcon(g.id);
                }}
                className={`aspect-square rounded-2xl p-1 transition-all duration-200 hover:scale-105 active:scale-95 ${groupIcon(group.icon).id === g.id ? "bg-chip-on" : "hover:bg-hover"}`}
              >
                <GroupIconArt id={g.id} className="size-full rounded-full" />
              </button>
            ))}
          </div>
        )}
        {editing ? (
          <form
            className="mt-3 flex w-full items-end gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              const next = name.trim();
              if (next && next !== group.name) await onRename(next);
              setEditing(false);
            }}
          >
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={MAX_GROUP_NAME_LENGTH}
              aria-label="Group name"
              autoFocus
              onFocus={(e) => e.target.select()}
              className={FIELD}
            />
            <button type="submit" disabled={!name.trim()} className={TEXT_BUTTON}>
              Save
            </button>
          </form>
        ) : (
          <button onClick={() => setEditing(true)} disabled={left} className="mt-3 rounded-lg px-2 enabled:hover:bg-hover" title={left ? undefined : "Rename group"}>
            <h2 id="group-info-title" className="text-[22px] font-medium">
              {group.name}
            </h2>
          </button>
        )}
        <p className="mt-1 text-[14px] text-muted">{left ? "You left this group" : `Group · ${group.members.length} devices`}</p>
      </div>

      <ul className="mt-4 max-h-[40dvh] overflow-y-auto" aria-label="Members">
        {canAdd && (
          <li>
            <button onClick={onAdd} className={SHEET_ITEM}>
              <span className="flex size-10 items-center justify-center rounded-full bg-accent-fill text-white">
                <PlusIcon size={22} />
              </span>
              Add devices
            </button>
          </li>
        )}
        {members.map((id) => (
          <li key={id} className="flex items-center gap-4 px-6 py-2.5">
            <Avatar name={nameOf(id)} seed={id} />
            <span className="min-w-0 flex-1 truncate text-[16px]">{id === selfId ? "You" : nameOf(id)}</span>
            <span className="text-[13px] text-muted">{id === selfId || isOnline(id) ? "online" : ""}</span>
          </li>
        ))}
      </ul>
      {!left && (
        <button onClick={onLeave} className={`${SHEET_ITEM} text-danger`}>
          Leave group
        </button>
      )}
    </Sheet>
  );
}
