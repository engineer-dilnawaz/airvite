package io.github.engineerdilnawaz.landrop.core

import com.google.zxing.BarcodeFormat
import com.google.zxing.qrcode.QRCodeWriter
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * Scanning is how two devices that can't hear each other get connected, and the emulator's camera can't show a real
 * code, so these check the two halves a scan relies on: reading a code out of a camera frame, and turning what it
 * says into the address to join.
 */
class QrScanTest {
    /** A camera frame's Y plane holding a QR code: dark modules near 0, the rest near 255, with padding past each row. */
    private fun frame(text: String, scale: Int = 6, padding: Int = 16): Triple<ByteArray, Int, Int> {
        val matrix = QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, 0, 0)
        val size = matrix.width * scale
        val stride = size + padding
        val bytes = ByteArray(stride * size) { 0xF0.toByte() }
        for (y in 0 until size) for (x in 0 until size) if (matrix[x / scale, y / scale]) bytes[y * stride + x] = 0x10
        return Triple(bytes, stride, size)
    }

    @Test fun readsThisPhonesOwnCodeFromAFrameWhoseRowsArePadded() {
        val (bytes, stride, size) = frame("http://192.168.0.42:4545")
        assertEquals("http://192.168.0.42:4545", decodeQr(bytes, stride, size, size))
    }

    // A code only counts inside the scanning square: one elsewhere in the picture mustn't connect by accident.
    @Test fun aCodeOutsideTheScanningSquareIsNotRead() {
        val (code, codeStride, size) = frame("http://192.168.0.42:4545")
        // The code sits in the left half of a frame twice as wide; the right half is plain.
        val stride = size * 2
        val bytes = ByteArray(stride * size) { 0xF0.toByte() }
        for (y in 0 until size) System.arraycopy(code, y * codeStride, bytes, y * stride, size)
        assertNull(decodeQr(bytes, stride, size, size, left = size, top = 0, cropHeight = size))
        assertEquals("http://192.168.0.42:4545", decodeQr(bytes, stride, size, size, left = 0, top = 0, cropHeight = size))
    }

    // Scan from Gallery: a screenshot of a laptop's code, with the rest of its screen around it, is read like the camera's.
    @Test fun readsACodeFromAPickedPicture() {
        val matrix = QRCodeWriter().encode("http://192.168.0.42:4545/?via=qr", BarcodeFormat.QR_CODE, 0, 0)
        val scale = 5
        val width = 600
        val height = 900
        val pixels = IntArray(width * height) { 0xFF202428.toInt() }
        // A white card holding the code, part way down a dark screen.
        val left = 100
        val top = 300
        val side = (matrix.width + 8) * scale
        for (y in 0 until side) for (x in 0 until side) pixels[(top + y) * width + left + x] = 0xFFFFFFFF.toInt()
        for (y in 0 until matrix.height * scale) for (x in 0 until matrix.width * scale) {
            if (matrix[x / scale, y / scale]) pixels[(top + 4 * scale + y) * width + left + 4 * scale + x] = 0xFF111317.toInt()
        }
        assertEquals("http://192.168.0.42:4545/?via=qr", decodeQrPixels(pixels, width, height))
        assertNull(decodeQrPixels(IntArray(width * height) { 0xFF808080.toInt() }, width, height))
    }

    @Test fun aFrameWithNoCodeReadsAsNothing() {
        assertNull(decodeQr(ByteArray(200 * 200) { 0x80.toByte() }, 200, 200, 200))
    }

    // A laptop's code is its web app's link, with a path and ?via=qr, but joining needs only where it is.
    @Test fun aLaptopsCodeComesDownToItsAddress() {
        assertEquals("http://192.168.0.42:4600", landropAddress("http://192.168.0.42:4600/?via=qr"))
    }

    @Test fun aPhonesPlainAddressStaysAsItIs() {
        assertEquals("http://10.0.0.7:4545", landropAddress(" http://10.0.0.7:4545 "))
    }

    // Any QR code can be in front of the camera: a Wi-Fi code or plain words must not be tried as a device.
    @Test fun codesThatArentLinksAreNotAddresses() {
        assertNull(landropAddress("WIFI:S:Pond;T:WPA;P:sunflower42;;"))
        assertNull(landropAddress("hello there"))
        assertNull(landropAddress("mailto:someone@example.com"))
    }

    // A website's code is a link too, but trying it as a device would reach out to the internet and fail oddly.
    @Test fun aWebsitesLinkIsNotAnAddress() {
        assertNull(landropAddress("https://example.com/menu"))
        assertEquals("http://my-mac.local:4545", landropAddress("http://my-mac.local:4545"))
    }

    // A guest invite carries a one-person key for a browser: the scanner must say so, never pair with its host.
    @Test fun aGuestInviteIsToldApartFromADevicesCode() {
        assertEquals(true, isGuestInvite("http://192.168.0.42:4545/g#i=abc&k=xyz"))
        assertEquals(false, isGuestInvite("http://192.168.0.42:4545/?via=qr"))
        assertEquals(false, isGuestInvite("http://192.168.0.42:4545"))
    }

    // Since 0.2.27 a laptop's or phone's invite and share codes go by the website, the device's address after the #.
    // Scanning one with the app must not say "That's not an AirVite code" (owner's P1): an invite offers to pair with
    // its maker, a share link opens in the browser.
    @Test
    fun codesThroughTheWebsiteAreAirViteCodes() {
        val invite = "https://airvite.vercel.app/g#h=10.0.2.16:4545&i=abcDEF123_-abcDEF123_-&k=keykeykeykeykeykeykeyk&g=BAAA"
        assertEquals(true, isGuestInvite(invite))
        assertEquals(false, isShareLink(invite))
        assertEquals("http://10.0.2.16:4545", landropAddress(invite))
        val share = "https://airvite.vercel.app/s#h=192.168.1.5:4545&s=TWHaM9N&k=abc&g=BAAA"
        assertEquals(true, isShareLink(share))
        assertEquals(false, isGuestInvite(share))
        assertEquals(true, isShareLink("http://192.168.1.5:4545/g#s=TWHaM9N&k=abc"))
        assertEquals(false, isGuestInvite("http://192.168.1.5:4545/g#s=TWHaM9N&k=abc"))
        // The old website forwards to the new one, so its codes count too.
        assertEquals("http://10.0.2.16:4545", landropAddress("https://landdrop.vercel.app/g#h=10.0.2.16:4545&i=a&k=b"))
        // Only a device on the network after the #, and only from AirVite's own website.
        assertNull(landropAddress("https://airvite.vercel.app/g#h=evil.example.com&i=a&k=b"))
        assertNull(landropAddress("https://airvite.vercel.app/g#h=10.0.0.1@evil.com&i=a&k=b"))
        assertNull(landropAddress("https://elsewhere.app/g#h=10.0.2.16:4545&i=a&k=b"))
        assertNull(landropAddress("https://airvite.vercel.app/dashboard#h=10.0.2.16:4545"))
        assertEquals(false, isGuestInvite("https://example.com/g#i=abc&k=xyz"))
    }
}
