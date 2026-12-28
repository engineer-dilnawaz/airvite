import { isGroupId, MAX_GROUP_MEMBERS, MAX_GROUP_NAME_LENGTH, type WireGroup } from "@landrop/protocol";
import { deviceIdOf, groupCreatorProven, groupIdOf, groupRemovalValid, nonce } from "./pair-crypto.js";

/**
 * A group made on paired phones that this laptop is in, as this laptop keeps it. There's no host in the middle:
 * every member keeps its own copy and tells the others, over the paired channel it has with each of them, what's
 * said and what changed. So it's end-to-end encrypted between each two members, as a paired chat is, and reaches
 * only the members this laptop is paired with. The rules are the Android app's (core/Groups.kt), kept the same here.
 * `id` is the phone's `grp:<hex>`; this laptop's window knows the chat as phoneGroupChatId(id).
 */
export interface PhoneGroup {
  id: string;
  name: string;
  icon?: string;
  createdBy: string;
  createdAt: number;
  /** When it was last renamed, given a new icon or added to: the newest change wins. */
  updatedAt: number;
  /** Long-term device ids of who's in it now, this laptop's own among them. */
  members: string[];
  /** Names as members passed them on: the only name this laptop has for a member it isn't paired with. */
  names: Record<string, string>;
  /** Who left, and when, so news from a member who hadn't heard yet can't bring them back. */
  left: Record<string, number>;
  /** Left and then deleted here: off the chat list until someone adds this laptop again. Never sent. */
  deleted?: boolean;
  /** Out because the creator removed this laptop: the creator's device id, for "<name> removed you". Never sent. */
  removedBy?: string;
  /**
   * The creator's public key and the salt the group's id was made from, once they're shown to fit the id (groupIdOf):
   * only then is `createdBy` known for sure, and only removals signed with this key are taken. Missing for a group
   * made before ids were made this way: nobody can be removed from one of those.
   */
  creatorKey?: string;
  creatorSalt?: string;
  /** When each member last joined as far as this laptop heard: a removal signed before then is an old one replayed. Never sent. */
  addedAt?: Record<string, number>;
  /** Who the creator removed and when, oldest first, for "<creator> removed <name>" in the chat. Never sent. */
  removals?: { by: string; member: string; at: number }[];
}

/** A new group's id, in the phones' form (Groups.newId): made from its creator's key (groupIdOf), with the salt that proves it. */
export function newSignedGroupId(creatorKey: string): { id: string; creatorKey: string; creatorSalt: string } {
  const creatorSalt = nonce();
  return { id: groupIdOf(creatorKey, creatorSalt), creatorKey, creatorSalt };
}

/** The most removals a group remembers for its chat. */
const MAX_REMOVALS = 200;

const DEVICE_ID = /^[0-9a-f]{32}$/;
const ICON = /^[a-z-]{1,32}$/;
const MAX_MEMBER_NAME = 64;

/**
 * What a member's news (`incoming`, from device `from`) makes of a group here, or undefined to ignore it. A group
 * this laptop isn't in counts only as an invitation from one of its members that names this laptop; after leaving,
 * only when this laptop was added again since. Members are only ever added this way, never dropped; the name and
 * icon follow the newest change.
 */
export function mergeGroup(local: PhoneGroup | undefined, incoming: WireGroup, added: string[], from: string, self: string): PhoneGroup | undefined {
  if (!isGroupId(incoming.id) || (local && local.id !== incoming.id)) return undefined;
  const name = incoming.name.trim().slice(0, MAX_GROUP_NAME_LENGTH);
  if (!name) return undefined;
  const theirs = [...new Set(incoming.members.filter((m) => DEVICE_ID.test(m)))];
  const left = local?.left ?? {};
  const inIt = !!local?.members.includes(self);
  if (inIt) {
    if (!local!.members.includes(from)) return undefined;
  } else {
    if (!theirs.includes(from) || !theirs.includes(self)) return undefined;
    const leftAt = left[self];
    if (leftAt !== undefined && (!added.includes(self) || incoming.updatedAt <= leftAt)) return undefined;
  }
  const before = inIt ? local!.members : [];
  const joined = theirs.filter((m) => !before.includes(m) && (left[m] === undefined || (added.includes(m) && incoming.updatedAt > left[m]!)));
  const members = [...before, ...joined].slice(0, MAX_GROUP_MEMBERS);
  if (!members.includes(self)) return undefined;
  const newer = !inIt || incoming.updatedAt > local!.updatedAt;
  const passedOn = Object.fromEntries(
    Object.entries(incoming.names ?? {})
      .filter(([id, n]) => DEVICE_ID.test(id) && n.trim())
      .map(([id, n]) => [id, n.trim().slice(0, MAX_MEMBER_NAME)]),
  );
  const icon = newer ? (incoming.icon && ICON.test(incoming.icon) ? incoming.icon : undefined) : local!.icon;
  // Who made it: proven once its key and salt fit the id, and from then on never changed; till then only as claimed.
  const proven = local?.creatorKey
    ? { creatorKey: local.creatorKey, creatorSalt: local.creatorSalt! }
    : groupCreatorProven(incoming.id, incoming.creatorKey, incoming.creatorSalt)
      ? { creatorKey: incoming.creatorKey, creatorSalt: incoming.creatorSalt! }
      : undefined;
  const addedAt = { ...local?.addedAt, ...Object.fromEntries(joined.map((m) => [m, incoming.updatedAt])) };
  return {
    ...(local?.removals && { removals: local.removals }),
    id: incoming.id,
    name: newer ? name : local!.name,
    ...(icon && { icon }),
    createdBy: proven ? deviceIdOf(proven.creatorKey) : (local?.createdBy ?? incoming.createdBy),
    ...proven,
    addedAt,
    createdAt: local?.createdAt ?? incoming.createdAt,
    updatedAt: Math.max(local?.updatedAt ?? 0, incoming.updatedAt),
    members,
    // A name already here stays: this laptop's own word for its paired devices comes first anyway.
    names: { ...passedOn, ...local?.names },
    left: Object.fromEntries(Object.entries(left).filter(([id]) => !joined.includes(id))),
  };
}

/** `who` left at `at`: out of the members, and remembered as having left. Undefined if they weren't in it. */
export function leaveGroup(group: PhoneGroup, who: string, at: number): PhoneGroup | undefined {
  if (!group.members.includes(who)) return undefined;
  return { ...group, members: group.members.filter((m) => m !== who), left: { ...group.left, [who]: at } };
}

/**
 * Its creator (`by`) removed `member` at `at`: taken as that member leaving, so news from members who hadn't heard yet
 * can't bring them back. Undefined unless `by` is the creator and still in it, and `member` is someone else in it:
 * only the creator removes anyone, and never themselves.
 */
export function removeMember(group: PhoneGroup, by: string, member: string, at: number): PhoneGroup | undefined {
  if (by !== group.createdBy || member === by || !group.members.includes(by)) return undefined;
  return leaveGroup(group, member, at);
}

/**
 * A removal signed by the creator (`event`, from whichever member passed it on): that member is out, as if they'd
 * left. Undefined to ignore it: when the creator isn't proven (by what this laptop holds, or the key and salt the
 * removal carries), the signature doesn't check, it was signed before the member last joined (an old one replayed),
 * the creator had left by then, or the member isn't in it (already out: heard twice, so it isn't passed on again).
 */
export function removeSigned(
  group: PhoneGroup,
  event: { member: string; at: number; sig?: string; creatorKey?: string; creatorSalt?: string },
  now: number,
): PhoneGroup | undefined {
  const proven = group.creatorKey
    ? { creatorKey: group.creatorKey, creatorSalt: group.creatorSalt! }
    : groupCreatorProven(group.id, event.creatorKey, event.creatorSalt)
      ? { creatorKey: event.creatorKey, creatorSalt: event.creatorSalt! }
      : undefined;
  if (!proven || !groupRemovalValid(proven.creatorKey, group.id, event.member, event.at, event.sig)) return undefined;
  if (event.at <= (group.addedAt?.[event.member] ?? -1)) return undefined;
  const by = deviceIdOf(proven.creatorKey);
  const creatorWasIn = group.members.includes(by) || (group.left[by] ?? -1) > event.at;
  if (!creatorWasIn || event.member === by || !group.members.includes(event.member)) return undefined;
  const at = Math.min(event.at, now);
  const out = leaveGroup(group, event.member, at)!;
  return { ...out, createdBy: by, ...proven, removals: [...(group.removals ?? []), { by, member: event.member, at }].slice(-MAX_REMOVALS) };
}

/** As members tell each other of it: names only of those in it now. */
export function toWire(group: PhoneGroup): WireGroup {
  const names = Object.fromEntries(Object.entries(group.names).filter(([id]) => group.members.includes(id)));
  return {
    id: group.id,
    name: group.name,
    ...(group.icon && { icon: group.icon }),
    members: group.members,
    createdBy: group.createdBy,
    createdAt: group.createdAt,
    updatedAt: group.updatedAt,
    ...(Object.keys(names).length && { names }),
    ...(group.creatorKey && group.creatorSalt && { creatorKey: group.creatorKey, creatorSalt: group.creatorSalt }),
  };
}
