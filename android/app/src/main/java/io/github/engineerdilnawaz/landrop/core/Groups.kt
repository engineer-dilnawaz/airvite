package io.github.engineerdilnawaz.landrop.core

/**
 * A group of paired devices, as this phone keeps it. There's no laptop in the middle: every member keeps its own copy
 * and tells the others what's said and what changed, over the paired channel it has with each of them (see [Paired]).
 * So what's said in a group is end-to-end encrypted between each two members, as a paired chat is, and reaches only
 * the members this phone is paired with: one it isn't paired with neither hears from it nor is heard by it.
 *
 * The rules are the laptops' (apps/lan-server/src/chat.ts): any member renames it, changes its icon or adds devices,
 * and a device leaves only by itself. `left` remembers who left and when, so news from a member who hadn't heard yet
 * can't bring them back; only being added again after that can.
 */
data class Group(
    val id: String,
    val name: String,
    val icon: String?,
    val createdBy: String,
    val createdAt: Long,
    /** When it was last renamed, given a new icon or added to: the newest change wins. */
    val updatedAt: Long,
    /** Long-term device ids of who's in it now, this phone's own among them. */
    val members: List<String>,
    /** Names as members passed them on: the only name this phone has for a member it isn't paired with. */
    val names: Map<String, String> = emptyMap(),
    /** Who left, and when. */
    val left: Map<String, Long> = emptyMap(),
) {
    fun has(id: String) = id in members

    fun toWire() = WireGroup(id, name, icon, members, createdBy, createdAt, updatedAt, names.filterKeys { it in members }.takeIf { it.isNotEmpty() })
}

object Groups {
    /** The laptops' MAX_GROUP_NAME_LENGTH and MAX_GROUP_MEMBERS. */
    const val MAX_NAME = 64
    const val MAX_MEMBERS = 32
    private const val MAX_MEMBER_NAME = 64
    private val DEVICE_ID = Regex("^[0-9a-f]{32}$")
    /** The laptops' group icon ids: lower-case words, as GroupIconSchema. */
    private val ICON = Regex("^[a-z-]{1,32}$")

    /** A new group's id, in the laptops' form. */
    fun newId(): String {
        val bytes = ByteArray(16).also { java.security.SecureRandom().nextBytes(it) }
        return "grp:" + bytes.joinToString("") { "%02x".format(it) }
    }

    /**
     * What a member's news (`incoming`, from device `from`) makes of a group here, or null to ignore it. A group this
     * phone isn't in counts only as an invitation from one of its members that names this phone; after leaving, only
     * when this phone was added again since. Members are only ever added this way, never dropped; the name and icon
     * follow the newest change.
     */
    fun merge(local: Group?, incoming: WireGroup, added: List<String>, from: String, self: String): Group? {
        if (!isGroupId(incoming.id) || (local != null && local.id != incoming.id)) return null
        val name = incoming.name.trim().take(MAX_NAME).ifEmpty { return null }
        val theirs = incoming.members.filter { DEVICE_ID.matches(it) }.distinct()
        val left = local?.left.orEmpty()
        val inIt = local?.has(self) == true
        if (inIt) {
            if (!local!!.has(from)) return null
        } else {
            if (from !in theirs || self !in theirs) return null
            val leftAt = left[self]
            if (leftAt != null && (self !in added || incoming.updatedAt <= leftAt)) return null
        }
        val before = if (inIt) local!!.members else emptyList()
        val joined = theirs.filter { m -> m !in before && left[m].let { at -> at == null || (m in added && incoming.updatedAt > at) } }
        val members = (before + joined).take(MAX_MEMBERS)
        if (self !in members) return null
        val newer = !inIt || incoming.updatedAt > local!!.updatedAt
        val passedOn = incoming.names.orEmpty()
            .filter { (id, n) -> DEVICE_ID.matches(id) && n.isNotBlank() }
            .mapValues { it.value.trim().take(MAX_MEMBER_NAME) }
        return Group(
            id = incoming.id,
            name = if (newer) name else local!!.name,
            icon = if (newer) incoming.icon?.takeIf { ICON.matches(it) } else local!!.icon,
            createdBy = local?.createdBy ?: incoming.createdBy,
            createdAt = local?.createdAt ?: incoming.createdAt,
            updatedAt = maxOf(local?.updatedAt ?: 0L, incoming.updatedAt),
            members = members,
            // A name already here stays: this phone's own word for its paired devices comes first anyway.
            names = passedOn + local?.names.orEmpty(),
            left = left - joined.toSet(),
        )
    }

    /** `who` left at `at`: out of the members, and remembered as having left. Null if they weren't in it. */
    fun leave(group: Group, who: String, at: Long): Group? =
        if (!group.has(who)) null else group.copy(members = group.members - who, left = group.left + (who to at))

    /**
     * Its creator (`by`) removed `member` at `at`: taken as that member leaving, so news from members who hadn't heard
     * yet can't bring them back. Null unless `by` is the creator and still in it, and `member` is someone else in it:
     * only the creator removes anyone, and never themselves. The laptops' removeMember (phone-groups.ts).
     */
    fun remove(group: Group, by: String, member: String, at: Long): Group? =
        if (by != group.createdBy || member == by || !group.has(by)) null else leave(group, member, at)

    /**
     * Who hears what this phone says in a group: every other member it's paired with and still paired to. Members it
     * isn't paired with can't be reached from here at all.
     */
    fun audience(group: Group, self: String, paired: (String) -> PairedDevice?): List<PairedDevice> =
        if (!group.has(self)) emptyList() else group.members.filter { it != self }.mapNotNull(paired).filter { !it.unpaired }

    /** A name for a member: this phone's own for a paired device, else the one passed on, else "Someone". */
    fun nameOf(group: Group, id: String, paired: (String) -> PairedDevice?): String =
        paired(id)?.name ?: group.names[id] ?: "Someone"
}

/** News only a LANDrop that keeps groups understands: one that doesn't refuses it. */
val PeerEvent.aboutGroups: Boolean
    get() = this is PeerEvent.Group || this is PeerEvent.GroupMessage || this is PeerEvent.GroupRead || this is PeerEvent.GroupLeave
