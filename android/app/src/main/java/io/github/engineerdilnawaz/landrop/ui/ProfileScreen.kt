package io.github.engineerdilnawaz.landrop.ui

import io.github.engineerdilnawaz.landrop.core.copyText
import android.net.Uri
import android.os.Build
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import io.github.engineerdilnawaz.landrop.core.NameSource
import io.github.engineerdilnawaz.landrop.core.Node
import io.github.engineerdilnawaz.landrop.core.PhotoFrame
import kotlinx.coroutines.launch

/** Your profile as others see it: face, name, whether you can be found, and this phone's details. Edit opens the edit flow. */
@Composable
fun ProfileScreen(node: Node, go: Go) {
    val name = query(node, "") { node.selfName() }
    val paired = query(node, 0) { node.store.paired().size }
    val address = query(node, null as String?) { node.address() }
    val toaster = LocalToaster.current
    val context = androidx.compose.ui.platform.LocalContext.current
    var copied by rememberCopied()
    val scope = rememberCoroutineScope()
    // A new photo from the full-screen photo's header, with Edit profile's picker: just the one picture, no storage
    // permission. It's framed first, then saved.
    var framing by remember { mutableStateOf<Pair<Uri, ImageBitmap>?>(null) }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri != null) scope.launch {
            val picture = decodeForFraming(context, uri)
            if (picture == null) toaster.show("That picture couldn't be opened") else framing = uri to picture
        }
    }
    framing?.let { (uri, picture) ->
        FramePhotoSheet(picture, onCancel = { framing = null }) { frame ->
            framing = null
            scope.launch { toaster.show(if (node.usePhoto(uri, frame)) "Profile photo changed" else "That picture couldn't be used") }
        }
    }

    Column(Modifier.fillMaxSize().background(colors.panel)) {
        Header("Profile", back = { go.back() })
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).navigationBarsPadding()) {
            Column(Modifier.fillMaxWidth().padding(top = 16.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                var full by remember { mutableStateOf(false) }
                SelfAvatar(node, 128.dp, Modifier.clip(CircleShape).clickable { full = true })
                if (full) FullAvatar({ full = false }, name, onChange = { picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }) { SelfAvatar(node, it) }
                Spacer(Modifier.height(16.dp))
                Text(
                    name, Modifier.padding(horizontal = 24.dp), fontSize = 26.sp, fontWeight = FontWeight.Bold, color = colors.foreground,
                    textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis,
                )
                Spacer(Modifier.height(6.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (address != null) {
                        Pulse(10.dp)
                        Spacer(Modifier.width(6.dp))
                        Text("Visible on this Wi-Fi", fontSize = 14.sp, color = colors.accent)
                    } else {
                        Text("Not on Wi-Fi", fontSize = 14.sp, color = colors.muted)
                    }
                }
                Spacer(Modifier.height(20.dp))
                Row(Modifier.padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    QuickAction(Ico.Edit, "Edit profile", Modifier.weight(1f)) { go.editProfile() }
                    QuickAction(Ico.Scan, "My code", Modifier.weight(1f)) { go.connect() }
                }
            }

            GroupLabel("This phone")
            Card {
                InfoRow("Device", "${Build.MANUFACTURER.replaceFirstChar { it.uppercase() }} ${Build.MODEL}")
                InfoDivider()
                InfoRow("Android", Build.VERSION.RELEASE)
                InfoDivider()
                InfoRow("Paired with", if (paired == 1) "1 device" else "${paired.grouped()} devices")
                if (address != null) {
                    InfoDivider()
                    Row(
                        Modifier.fillMaxWidth().clickable {
                            copyText(context, address)
                            copied = true
                            toaster.show("Address copied")
                        }.padding(horizontal = 18.dp, vertical = 14.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text("Address", Modifier.weight(1f), fontSize = 15.sp, color = colors.muted)
                        Text(address, fontSize = 15.sp, color = colors.foreground, maxLines = 1)
                        Spacer(Modifier.width(10.dp))
                        CopyTick(copied, 17.dp, colors.muted)
                    }
                }
            }
            Text(
                "Your name and face show next to everything you send, on every device you're paired with and in the device list on this Wi-Fi.",
                Modifier.padding(horizontal = 24.dp, vertical = 10.dp), fontSize = 13.sp, color = colors.muted,
            )
            Spacer(Modifier.height(24.dp))
        }
    }
}

/** One of the two buttons under your name: a soft field-coloured tile with an icon over its label. */
@Composable
private fun QuickAction(icon: ImageVector, label: String, modifier: Modifier, onClick: () -> Unit) {
    Column(
        modifier.clip(Squircle(20.dp)).background(colors.field).clickable(onClick = onClick).padding(vertical = 14.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Icon(icon, null, Modifier.size(22.dp), tint = colors.chipOnInk)
        Spacer(Modifier.height(6.dp))
        Text(label, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = colors.foreground)
    }
}

@Composable
internal fun InfoRow(label: String, value: String) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 18.dp, vertical = 14.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.weight(1f), fontSize = 15.sp, color = colors.muted)
        Text(value, fontSize = 15.sp, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
internal fun InfoDivider() = HorizontalDivider(Modifier.padding(start = 18.dp), thickness = 0.5.dp, color = colors.muted.copy(alpha = 0.18f))

/** How many animals are suggested on Edit profile; the whole collection is a tap away. */
private const val QUICK_AVATARS = 5

/** The face being edited: unchanged, an animal, a new photo (with its picture for the preview), or back to the one the id picks. */
private sealed interface Face {
    data object Keep : Face
    data class Animal(val id: String) : Face
    data class Photo(val uri: Uri, val picture: ImageBitmap, val frame: PhotoFrame) : Face
    data object Default : Face
}

/**
 * Editing your profile: nothing changes until Save, so a name half-typed or an animal tried on never reaches the other
 * devices. Leaving with changes asks first.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun EditProfileScreen(node: Node, go: Go) {
    val name = query(node, null as String?) { node.selfName() }
    // Where the name comes from: the phone's Bluetooth name, its own name, or one typed here.
    val savedSource = query(node, null as NameSource?) { node.nameSource() }
    val ownName = query(node, null as String?) { node.store.name() }
    val bluetoothName = query(node, null as String?) { node.bluetooth.name() }
    val phoneName = query(node, null as String?) { node.phoneName() }
    val initialSource = savedSource ?: when {
        ownName != null -> NameSource.Own
        bluetoothName != null -> NameSource.Bluetooth
        else -> NameSource.Phone
    }
    val chosen = query(node, null as String?) { node.store.setting("avatar") }
    val own by node.avatars.self.collectAsStateWithLifecycle()
    val toaster = LocalToaster.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    var draft by rememberSaveable(name) { mutableStateOf(ownName ?: name ?: "") }
    var source by rememberSaveable(initialSource) { mutableStateOf(initialSource) }
    var face by remember { mutableStateOf<Face>(Face.Keep) }
    var leaving by remember { mutableStateOf(false) }
    var saving by remember { mutableStateOf(false) }
    var browsing by rememberSaveable { mutableStateOf(false) }
    var round by remember { mutableStateOf(0) }

    // What the face would be after Save, to ring the picked animal and offer the right photo actions.
    val animal = when (val f = face) { is Face.Animal -> f.id; Face.Keep -> if (own == null) chosen else null; else -> null }
    val hasPhoto = face is Face.Photo || (face == Face.Keep && own != null)
    val nameChanged = name != null && (source != initialSource || (source == NameSource.Own && draft.trim() != (ownName ?: name)))
    val changed = face != Face.Keep || nameChanged
    val valid = source != NameSource.Own || draft.isNotBlank()
    // Dealt once the name has loaded, so picking one doesn't shuffle the row under your finger; one picked from the
    // whole collection takes the last place, so it's always visible.
    val suggested = remember(name) { suggestedAvatars(QUICK_AVATARS, name ?: "", node.store.identity.id) }
    val quick = if (animal == null || animal in suggested) suggested else suggested.dropLast(1) + animal
    // The animal in playful name ideas: the one picked, or the one this phone shows without picking.
    val animalName = (animal ?: avatarChoices[faceIndex(node.store.identity.id)].first).replaceFirstChar { it.uppercase() }
    val ideas = nameIdeas(name ?: "", Build.MODEL, animalName, round).filter { it != draft.trim() && it.length <= 64 }

    // The system's photo picker hands over just the one picture, so no storage permission is asked for.
    // Framed first, as on the laptop; shown framed, saved with Save.
    var framing by remember { mutableStateOf<Pair<Uri, ImageBitmap>?>(null) }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri != null) scope.launch {
            val picture = decodeForFraming(context, uri)
            if (picture == null) toaster.show("That picture couldn't be opened") else framing = uri to picture
        }
    }
    framing?.let { (uri, picture) ->
        FramePhotoSheet(picture, onCancel = { framing = null }) { frame ->
            framing = null
            face = Face.Photo(uri, picture.framed(frame), frame)
        }
    }
    val pickPhoto = { picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }

    fun save() {
        if (saving || !valid) return
        saving = true
        scope.launch {
            val ok = when (val f = face) {
                is Face.Photo -> node.usePhoto(f.uri, f.frame)
                is Face.Animal -> { node.pickAvatar(f.id); true }
                Face.Default -> { node.removePhoto(); true }
                Face.Keep -> true
            }
            if (nameChanged) node.useName(source, draft)
            saving = false
            if (!ok) return@launch toaster.show("That picture couldn't be used")
            toaster.show("Profile saved")
            go.back()
        }
    }
    val tryLeave: () -> Unit = { if (changed) leaving = true else go.back() }
    BackHandler(changed) { leaving = true }

    Column(Modifier.fillMaxSize().background(colors.panel)) {
        Header("Edit profile", back = tryLeave)
        Box(Modifier.weight(1f)) {
        // The keyboard covers the Save button rather than lifting it; the form alone makes room, so the name field can
        // still scroll clear of the keyboard.
        Column(Modifier.fillMaxSize().imePadding().verticalScroll(rememberScrollState())) {
            var full by remember { mutableStateOf(false) }
            Box(Modifier.align(Alignment.CenterHorizontally).padding(top = 12.dp)) {
                Box(Modifier.clip(CircleShape).clickable { full = true }) { FacePreview(node, face, draft, 128) }
                if (full) FullAvatar({ full = false }) { FacePreview(node, face, draft, it.value.toInt()) }
                Box(
                    Modifier.align(Alignment.BottomEnd).offset(2.dp, 2.dp).size(44.dp).clip(CircleShape).background(colors.panel).padding(3.dp)
                        .clip(CircleShape).background(colors.accentFill).clickable { pickPhoto() },
                    contentAlignment = Alignment.Center,
                ) { Icon(Ico.Camera, "Choose a photo", Modifier.size(20.dp), tint = Color.White) }
            }
            Row(Modifier.align(Alignment.CenterHorizontally).padding(top = 12.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                TextAction(if (hasPhoto) "Change photo" else "Use a photo") { pickPhoto() }
                if (hasPhoto || animal != null) TextAction("Reset", color = colors.danger) { face = Face.Default }
            }

            GroupLabel("Name")
            // Whole chips wrap to a new line on a narrow screen, as the name ideas below do; a chip's own text never wraps.
            FlowRow(
                Modifier.padding(horizontal = 16.dp).padding(bottom = 10.dp), horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                // The Bluetooth name can only be read once Nearby devices is allowed.
                if (bluetoothName != null) FilterChip("Bluetooth name", source == NameSource.Bluetooth) { source = NameSource.Bluetooth }
                FilterChip("Phone's name", source == NameSource.Phone) { source = NameSource.Phone }
                FilterChip("My own", source == NameSource.Own) { source = NameSource.Own }
            }
            if (source != NameSource.Own) {
                val follows = if (source == NameSource.Bluetooth) bluetoothName ?: phoneName else phoneName
                Row(
                    Modifier.padding(horizontal = 16.dp).fillMaxWidth().clip(Squircle(16.dp)).background(colors.field).padding(horizontal = 14.dp, vertical = 14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(if (source == NameSource.Bluetooth) Ico.Bluetooth else Ico.Mobile, null, Modifier.size(20.dp), tint = colors.muted)
                    Spacer(Modifier.width(10.dp))
                    Text(follows ?: "", fontSize = 15.sp, color = colors.foreground)
                }
                Text(
                    if (source == NameSource.Bluetooth) "Follows your phone: rename it in Bluetooth settings and it changes here, and on every device, too."
                    else "Follows your phone: rename it in Settings → About phone and it changes here, and on every device, too.",
                    Modifier.padding(horizontal = 24.dp, vertical = 8.dp), fontSize = 13.sp, color = colors.muted,
                )
            } else {
            SettingsField(draft, { draft = it }, "Your name", Modifier.padding(horizontal = 16.dp), icon = Ico.User, max = 64)
            Text(
                if (valid) "Shown next to your messages and in the device list." else "Your name can't be empty.",
                Modifier.padding(horizontal = 24.dp, vertical = 8.dp), fontSize = 13.sp, color = if (valid) colors.muted else colors.danger,
            )
            FlowRow(
                Modifier.padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp),
                itemVerticalAlignment = Alignment.CenterVertically,
            ) {
                for (idea in ideas) Text(
                    idea, Modifier.clip(Squircle(16.dp)).background(colors.field).clickable { draft = idea }.padding(horizontal = 12.dp, vertical = 7.dp),
                    fontSize = 13.sp, color = colors.foreground,
                )
                Box(Modifier.size(32.dp).clip(CircleShape).clickable { round++ }, contentAlignment = Alignment.Center) {
                    Icon(Ico.Refresh, "More name ideas", Modifier.size(17.dp), tint = colors.muted)
                }
            }
            }

            Row(Modifier.fillMaxWidth().padding(end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                GroupLabel("Or pick an animal", Modifier.weight(1f))
                TextAction("See all ${avatarChoices.size.grouped()}", Modifier.padding(top = 8.dp)) { browsing = true }
            }
            Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp)) {
                for (id in quick) {
                    Box(Modifier.weight(1f).clip(Squircle(16.dp)).clickable { face = Face.Animal(id) }.padding(vertical = 6.dp), contentAlignment = Alignment.Center) {
                        AnimalChoice(avatarChoices.first { it.first == id }.second, id, id == animal, 54)
                    }
                }
            }
            // Room under the last row so it scrolls clear of the Save button floating over the form.
            Spacer(Modifier.navigationBarsPadding().height(96.dp))
        }
        // The form fades out under the button, and the button stays solid when it can't be pressed yet, so the
        // animals never show through it.
        Box(
            Modifier.align(Alignment.BottomCenter).fillMaxWidth()
                .background(Brush.verticalGradient(0f to colors.panel.copy(alpha = 0f), 0.35f to colors.panel))
                .padding(horizontal = 16.dp).padding(top = 24.dp).navigationBarsPadding().padding(bottom = 12.dp)
        ) {
        Box(
            Modifier.fillMaxWidth().height(54.dp).clip(Pill)
                .background(if (changed && valid) colors.accentFill else lerp(colors.panel, colors.accentFill, 0.4f))
                .clickable(enabled = changed && valid && !saving) { save() },
            contentAlignment = Alignment.Center,
        ) { Text(if (saving) "Saving…" else "Save", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = Color.White) }
        }
        }
    }

    if (browsing) AvatarBrowser(animal, onPick = { face = Face.Animal(it); browsing = false }, onClose = { browsing = false })

    if (leaving) {
        Sheet(onDismiss = { leaving = false }, title = "Discard your changes?", subtitle = "What you changed here hasn't been saved.") {
            SheetButtons("Discard", danger = true, cancel = "Keep editing", onCancel = { leaving = false }) { leaving = false; go.back() }
        }
    }
}

/** The face as it would be after Save. */
@Composable
private fun FacePreview(node: Node, face: Face, name: String, size: Int) {
    val m = Modifier.size(size.dp).clip(CircleShape)
    when (face) {
        Face.Keep -> SelfAvatar(node, size.dp)
        is Face.Photo -> Image(face.picture, null, m, contentScale = ContentScale.Crop)
        is Face.Animal -> avatarChoices.firstOrNull { it.first == face.id }?.let { Image(painterResource(it.second), null, m) }
        Face.Default -> Avatar(name.ifBlank { " " }, node.store.identity.id, size.dp)
    }
}

/** An animal to pick: ringed in the accent, with a gap of panel colour, when it's the one. */
@Composable
private fun AnimalChoice(res: Int, label: String, picked: Boolean, size: Int = 68) {
    Box(
        Modifier.size(size.dp).clip(CircleShape).background(if (picked) colors.accent else Color.Transparent)
            .padding(2.5.dp).clip(CircleShape).background(colors.panel).padding(1.5.dp),
        contentAlignment = Alignment.Center,
    ) { Image(painterResource(res), label, Modifier.fillMaxSize().clip(CircleShape)) }
}
