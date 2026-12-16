package io.github.engineerdilnawaz.landrop.core

import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.RGBLuminanceSource
import com.google.zxing.ReaderException
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeReader
import java.net.URI

/**
 * The text of a QR code in one camera frame's brightness (the Y plane: [rowStride] bytes a row, [height] rows), or null
 * when there's none it can read. Only the crop from [left], [top] of [width] by [cropHeight] is looked at, so a code
 * counts only inside the scanning square.
 */
fun decodeQr(luminance: ByteArray, rowStride: Int, width: Int, height: Int, left: Int = 0, top: Int = 0, cropHeight: Int = height): String? = try {
    val source = PlanarYUVLuminanceSource(luminance, rowStride, top + cropHeight, left, top, width, cropHeight, false)
    QRCodeReader().decode(BinaryBitmap(HybridBinarizer(source)), mapOf(DecodeHintType.TRY_HARDER to true)).text
} catch (_: ReaderException) {
    null
}

/**
 * The text of a QR code anywhere in a still picture ([pixels] as ARGB, [width] by [height]), such as a screenshot of
 * another device's code picked from the gallery; null when there's none it can read.
 */
fun decodeQrPixels(pixels: IntArray, width: Int, height: Int): String? = try {
    QRCodeReader().decode(BinaryBitmap(HybridBinarizer(RGBLuminanceSource(width, height, pixels))), mapOf(DecodeHintType.TRY_HARDER to true)).text
} catch (_: ReaderException) {
    null
}

/**
 * The LANDrop address a scanned code points to: a laptop's code is its web app's link (http://192.168.0.42:4545/?via=qr),
 * a phone's its plain address. Only scheme, host and port matter for joining; null when it isn't an http(s) link,
 * or is a website's: LANDrop's codes always carry a number address (or a .local name), never a domain.
 */
fun landropAddress(text: String): String? {
    val uri = runCatching { URI(text.trim()) }.getOrNull() ?: return null
    if (uri.scheme?.lowercase() !in setOf("http", "https") || uri.host.isNullOrEmpty()) return null
    val host = uri.host.lowercase()
    if (!Regex("""\d{1,3}(\.\d{1,3}){3}""").matches(host) && !host.startsWith("[") && !host.endsWith(".local")) return null
    return "${uri.scheme.lowercase()}://${uri.host}" + if (uri.port > 0) ":${uri.port}" else ""
}
