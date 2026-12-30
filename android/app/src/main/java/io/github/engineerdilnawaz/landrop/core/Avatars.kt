package io.github.engineerdilnawaz.landrop.core

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.net.Uri
import io.github.engineerdilnawaz.landrop.R
import io.ktor.client.plugins.timeout
import io.ktor.client.request.prepareGet
import io.ktor.client.statement.bodyAsChannel
import io.ktor.http.isSuccess
import io.ktor.utils.io.readRemaining
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.withContext
import kotlinx.io.readByteArray

/** A photo as it travels: its bytes and their content type. */
class Photo(val bytes: ByteArray, val type: String)

/**
 * Faces as photos: this phone's own (an animal picked in Profile, or a photo of the person's), served to other
 * LANDrops, and theirs, fetched once per version they announce and kept for when they're away. Laptops do the same
 * (apps/lan-server/src/app.ts, theirPhoto).
 */
/** The square of a picked photo that becomes the round picture, in fractions of the photo's width (top too). */
data class PhotoFrame(val left: Float, val top: Float, val side: Float) {
    /** That square on a [width]×[height] copy of the photo, always inside it. */
    fun on(width: Int, height: Int): android.graphics.Rect {
        val s = (side * width).toInt().coerceIn(1, minOf(width, height))
        val l = (left * width).toInt().coerceIn(0, width - s)
        val t = (top * width).toInt().coerceIn(0, height - s)
        return android.graphics.Rect(l, t, l + s, t + s)
    }
}

class Avatars(private val context: Context) {
    private val own = File(context.filesDir, "avatar.jpg")
    private val dir = File(context.filesDir, "avatars")
    private val _self = MutableStateFlow<Bitmap?>(null)
    /** This phone's own photo, when the person picked one. */
    val self: StateFlow<Bitmap?> = _self
    private val _photos = MutableStateFlow<Map<String, Bitmap>>(emptyMap())
    /** Other devices' photos, by id: here or away. */
    val photos: StateFlow<Map<String, Bitmap>> = _photos
    private val versions = ConcurrentHashMap<String, Long>()
    private val fetching = ConcurrentHashMap.newKeySet<String>()

    /** Reads what's kept from before; once, at start. */
    suspend fun load() = withContext(Dispatchers.IO) {
        if (own.exists()) _self.value = decode(own.readBytes(), SHOWN)
        val kept = buildMap {
            for (file in dir.listFiles().orEmpty()) {
                if (!safeId(file.name)) continue
                val at = File(dir, "${file.name}.at").takeIf { it.exists() }?.readText()?.toLongOrNull() ?: continue
                val bitmap = decode(file.readBytes(), SHOWN) ?: continue
                versions[file.name] = at
                put(file.name, bitmap)
            }
        }
        _photos.update { kept + it }
    }

    fun hasOwn() = own.exists()

    /** What this phone serves as its photo: the person's own, or the picked animal's picture. Null: the default face. */
    fun served(preset: String?): Photo? {
        if (own.exists()) return Photo(own.readBytes(), "image/jpeg")
        val res = PRESETS.firstOrNull { it.first == preset }?.second ?: return null
        return Photo(context.resources.openRawResource(res).use { it.readBytes() }, "image/png")
    }

    /**
     * Makes the picked image this phone's photo: cropped to its middle square, 512px, a JPEG small enough to send.
     * False when it couldn't be read as an image.
     */
    suspend fun setOwn(uri: Uri, frame: PhotoFrame? = null): Boolean = withContext(Dispatchers.IO) {
        val picked = runCatching {
            // ImageDecoder turns the photo the way the camera held it, and shrinks big ones while decoding.
            ImageDecoder.decodeBitmap(ImageDecoder.createSource(context.contentResolver, uri)) { decoder, info, _ ->
                decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
                val short = minOf(info.size.width, info.size.height)
                if (short > SIDE * 2) {
                    val scale = SIDE * 2f / short
                    decoder.setTargetSize((info.size.width * scale).toInt().coerceAtLeast(1), (info.size.height * scale).toInt().coerceAtLeast(1))
                }
            }
        }.getOrNull() ?: return@withContext false
        // Where it was framed, or the middle square when it wasn't.
        val short = minOf(picked.width, picked.height)
        val r = frame?.on(picked.width, picked.height) ?: android.graphics.Rect((picked.width - short) / 2, (picked.height - short) / 2, (picked.width + short) / 2, (picked.height + short) / 2)
        val square = Bitmap.createBitmap(picked, r.left, r.top, r.width(), r.height())
        val sized = Bitmap.createScaledBitmap(square, SIDE, SIDE, true)
        var quality = 90
        var bytes: ByteArray
        do {
            bytes = java.io.ByteArrayOutputStream().also { sized.compress(Bitmap.CompressFormat.JPEG, quality, it) }.toByteArray()
            quality -= 10
        } while (bytes.size > MAX_BYTES && quality > 10)
        if (bytes.size > MAX_BYTES) return@withContext false
        // Written whole, then swapped in: a laptop asking meanwhile gets the old photo or the new, never half.
        val temp = File(context.filesDir, "avatar.jpg.tmp")
        temp.writeBytes(bytes)
        temp.renameTo(own)
        _self.value = sized
        true
    }

    fun removeOwn() {
        own.delete()
        _self.value = null
    }

    /** Fetches a device's photo when it announces a version this phone doesn't have yet. */
    suspend fun fetch(id: String, url: String, at: Long) {
        if (!safeId(id) || versions[id] == at || !fetching.add(id)) return
        try {
            val bytes = runCatching {
                Net.client.prepareGet(url + Routes.PEER_AVATAR) { timeout { requestTimeoutMillis = 3_000; connectTimeoutMillis = 3_000 } }.execute { res ->
                    if (!res.status.isSuccess()) null
                    // Read no more than a photo may be, whatever it claims to be sending.
                    else res.bodyAsChannel().readRemaining(MAX_BYTES + 1L).readByteArray()
                }
            }.getOrNull() ?: return
            // Only image bytes are kept: checked by what they start with, not by what the sender says they are.
            if (bytes.size > MAX_BYTES || imageType(bytes) == null) return
            withContext(Dispatchers.IO) {
                val bitmap = decode(bytes, SHOWN) ?: return@withContext
                dir.mkdirs()
                File(dir, id).writeBytes(bytes)
                File(dir, "$id.at").writeText(at.toString())
                versions[id] = at
                _photos.update { it + (id to bitmap) }
            }
        } finally {
            fetching.remove(id)
        }
    }

    /** It announced no photo: back to its default face. */
    fun forget(id: String) {
        if (versions.remove(id) == null) return
        File(dir, id).delete()
        File(dir, "$id.at").delete()
        _photos.update { it - id }
    }

    /** Decodes no bigger than needed to show at `side` pixels. */
    private fun decode(bytes: ByteArray, side: Int): Bitmap? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
        var sample = 1
        while (minOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= side) sample *= 2
        return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })
    }

    companion object {
        /** MAX_AVATAR_BYTES on the laptops. */
        const val MAX_BYTES = 512 * 1024
        private const val SIDE = 512
        /** Big enough for the largest face on screen (Profile's). */
        private const val SHOWN = 384

        /** The twenty animals, in avatars.tsx's order, with their pictures. */
        val PRESETS = listOf(
            "panda" to R.drawable.avatar_panda, "fox" to R.drawable.avatar_fox, "cat" to R.drawable.avatar_cat, "deer" to R.drawable.avatar_deer,
            "dog" to R.drawable.avatar_dog, "bear" to R.drawable.avatar_bear, "rabbit" to R.drawable.avatar_rabbit, "koala" to R.drawable.avatar_koala,
            "tiger" to R.drawable.avatar_tiger, "lion" to R.drawable.avatar_lion, "pig" to R.drawable.avatar_pig, "frog" to R.drawable.avatar_frog,
            "monkey" to R.drawable.avatar_monkey, "owl" to R.drawable.avatar_owl, "penguin" to R.drawable.avatar_penguin, "chick" to R.drawable.avatar_chick,
            "hamster" to R.drawable.avatar_hamster, "elephant" to R.drawable.avatar_elephant, "wolf" to R.drawable.avatar_wolf, "raccoon" to R.drawable.avatar_raccoon,
            "parrot" to R.drawable.avatar_parrot, "flamingo" to R.drawable.avatar_flamingo, "duck" to R.drawable.avatar_duck, "eagle" to R.drawable.avatar_eagle,
            "toucan" to R.drawable.avatar_toucan, "puffin" to R.drawable.avatar_puffin, "peacock" to R.drawable.avatar_peacock, "hen" to R.drawable.avatar_hen,
            "cow" to R.drawable.avatar_cow, "sheep" to R.drawable.avatar_sheep, "giraffe" to R.drawable.avatar_giraffe, "zebra" to R.drawable.avatar_zebra,
            "sloth" to R.drawable.avatar_sloth, "hedgehog" to R.drawable.avatar_hedgehog, "otter" to R.drawable.avatar_otter, "seal" to R.drawable.avatar_seal,
            "whale" to R.drawable.avatar_whale, "octopus" to R.drawable.avatar_octopus, "turtle" to R.drawable.avatar_turtle, "hippo" to R.drawable.avatar_hippo,
        )

        /** Each preset's kind, as in avatars.tsx, for the collection's filters. */
        val KINDS = mapOf(
            "birds" to setOf("owl", "penguin", "chick", "parrot", "flamingo", "duck", "eagle", "toucan", "puffin", "peacock", "hen"),
            "wild" to setOf("panda", "fox", "deer", "bear", "koala", "tiger", "lion", "monkey", "elephant", "wolf", "raccoon", "giraffe", "zebra", "sloth", "hedgehog", "hippo"),
            "home" to setOf("cat", "dog", "rabbit", "pig", "hamster", "cow", "sheep"),
            "water" to setOf("frog", "otter", "seal", "whale", "octopus", "turtle"),
        )

        /** Ids name files here, so only plain ones: never a path. */
        private fun safeId(id: String) = Regex("[A-Za-z0-9_-]{1,128}").matches(id)

        /** imageType() on the laptops (apps/lan-server/src/chat.ts): jpeg, png or webp, by their first bytes. */
        fun imageType(b: ByteArray): String? {
            fun at(i: Int, vararg v: Int) = b.size >= i + v.size && v.indices.all { b[i + it].toInt() and 0xFF == v[it] }
            return when {
                at(0, 0xFF, 0xD8, 0xFF) -> "image/jpeg"
                at(0, 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A) -> "image/png"
                at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50) -> "image/webp"
                else -> null
            }
        }
    }
}
