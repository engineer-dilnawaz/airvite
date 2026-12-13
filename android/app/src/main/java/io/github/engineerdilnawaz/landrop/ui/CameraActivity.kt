package io.github.engineerdilnawaz.landrop.ui

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContract
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageCapture
import androidx.camera.core.ImageCaptureException
import androidx.camera.core.MirrorMode
import androidx.camera.video.FileOutputOptions
import androidx.camera.video.Recording
import androidx.camera.video.VideoRecordEvent
import androidx.camera.view.CameraController
import androidx.camera.view.LifecycleCameraController
import androidx.camera.view.PreviewView
import androidx.camera.view.video.AudioConfig
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * LANDrop's own camera, for a photo or a video to send. The phone's camera app saves a selfie the way others see you,
 * the mirror image of what was on screen while taking it; this one saves it as it was seen, like a mirror, on both
 * cameras' terms: photos and videos from the front camera are flipped to match its preview, the back camera's never.
 */
class CameraActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        // Drawn under the status and navigation bars, the controls padded clear of them and of the camera cutout.
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val video = intent.getBooleanExtra(VIDEO, false)
        setContent {
            CameraScreen(
                startVideo = video,
                onDone = { file ->
                    val uri = FileProvider.getUriForFile(this, "$packageName.files", file)
                    setResult(Activity.RESULT_OK, Intent().setData(uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
                    finish()
                },
                onClose = { finish() },
            )
        }
    }

    /** Opens the camera on photos (false) or videos (true); gives back what was taken, or null if closed. */
    class Take : ActivityResultContract<Boolean, Uri?>() {
        override fun createIntent(context: Context, input: Boolean) = Intent(context, CameraActivity::class.java).putExtra(VIDEO, input)
        override fun parseResult(resultCode: Int, intent: Intent?): Uri? = intent?.data.takeIf { resultCode == Activity.RESULT_OK }
    }

    companion object { private const val VIDEO = "video" }
}

/** A new file in the cache's camera folder, named like the phone's camera names them. */
private fun cameraFile(context: Context, video: Boolean): File {
    val dir = File(context.cacheDir, "camera").apply { mkdirs() }
    val stamp = SimpleDateFormat("yyyyMMdd_HHmmss", Locale.US).format(Date())
    return File(dir, if (video) "VID_$stamp.mp4" else "IMG_$stamp.jpg")
}

@SuppressLint("MissingPermission")
@Composable
private fun CameraScreen(startVideo: Boolean, onDone: (File) -> Unit, onClose: () -> Unit) {
    val context = LocalContext.current
    val owner = LocalLifecycleOwner.current
    val main = remember { ContextCompat.getMainExecutor(context) }
    var video by remember { mutableStateOf(startVideo) }
    var front by remember { mutableStateOf(false) }
    var recording by remember { mutableStateOf<Recording?>(null) }
    var startedAt by remember { mutableLongStateOf(0L) }
    var now by remember { mutableLongStateOf(0L) }
    var busy by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<String?>(null) }
    val flash = remember { Animatable(0f) }
    val scope = rememberCoroutineScope()

    val view = remember { PreviewView(context).apply { scaleType = PreviewView.ScaleType.FILL_CENTER } }
    val controller = remember {
        LifecycleCameraController(context).apply {
            // Front-camera videos come out as previewed; CameraX flips front-camera photos to match on its own.
            videoCaptureMirrorMode = MirrorMode.MIRROR_MODE_ON_FRONT_ONLY
        }
    }
    // Which cameras the phone has is known only once CameraX has started.
    var ready by remember { mutableStateOf(false) }
    DisposableEffect(owner) {
        controller.initializationFuture.addListener({ ready = true }, main)
        controller.bindToLifecycle(owner)
        view.controller = controller
        onDispose { recording?.stop(); controller.unbind(); view.controller = null }
    }
    LaunchedEffect(video) { controller.setEnabledUseCases(if (video) CameraController.VIDEO_CAPTURE else CameraController.IMAGE_CAPTURE) }
    LaunchedEffect(front, ready) {
        if (!ready) return@LaunchedEffect
        val wanted = if (front) CameraSelector.DEFAULT_FRONT_CAMERA else CameraSelector.DEFAULT_BACK_CAMERA
        if (controller.hasCamera(wanted)) controller.cameraSelector = wanted else if (front) { front = false; problem = "This phone has no front camera" }
    }
    LaunchedEffect(recording) { while (recording != null) { now = System.currentTimeMillis(); delay(250) } }
    LaunchedEffect(problem) { if (problem != null) { delay(2500); problem = null } }

    fun takePhoto() {
        if (busy) return
        busy = true
        scope.launch { flash.snapTo(0.8f); flash.animateTo(0f, tween(250)) }
        val file = cameraFile(context, video = false)
        val options = ImageCapture.OutputFileOptions.Builder(file)
            // Said outright, not left to CameraX: a selfie is saved as the preview showed it.
            .setMetadata(ImageCapture.Metadata().apply { isReversedHorizontal = front })
            .build()
        controller.takePicture(options, main, object : ImageCapture.OnImageSavedCallback {
            override fun onImageSaved(output: ImageCapture.OutputFileResults) = onDone(file)
            override fun onError(e: ImageCaptureException) { busy = false; problem = "Couldn't take the photo" }
        })
    }
    fun toggleRecording() {
        recording?.let { it.stop(); return }
        val file = cameraFile(context, video = true)
        val sound = ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        startedAt = System.currentTimeMillis(); now = startedAt
        recording = controller.startRecording(FileOutputOptions.Builder(file).build(), AudioConfig.create(sound), main) { event ->
            if (event is VideoRecordEvent.Finalize) {
                recording = null
                if (!event.hasError() || event.error == VideoRecordEvent.Finalize.ERROR_SOURCE_INACTIVE) onDone(file)
                else { file.delete(); problem = "Couldn't record the video" }
            }
        }
    }

    Box(Modifier.fillMaxSize().background(Color.Black)) {
        AndroidView({ view }, Modifier.fillMaxSize())
        // The shutter's flash.
        Box(Modifier.fillMaxSize().graphicsLayer { alpha = flash.value }.background(Color.White))

        Row(Modifier.fillMaxWidth().windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal)).padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
            RoundButton(Ico.Close, "Close", enabled = recording == null, onClick = onClose)
            Spacer(Modifier.weight(1f))
            if (recording != null) {
                Row(
                    Modifier.clip(RoundedCornerShape(50)).background(Color(0xFFE5484D)).padding(horizontal = 12.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(Modifier.size(8.dp).clip(CircleShape).background(Color.White))
                    Text(longClock(((now - startedAt) / 1000).toInt()), Modifier.padding(start = 6.dp), color = Color.White, fontSize = 15.sp, fontWeight = FontWeight.Medium)
                }
            }
            Spacer(Modifier.weight(1f))
            Spacer(Modifier.size(48.dp))
        }

        problem?.let {
            Text(
                it, Modifier.align(Alignment.Center).clip(RoundedCornerShape(50)).background(Color.Black.copy(alpha = 0.7f)).padding(horizontal = 16.dp, vertical = 10.dp),
                color = Color.White, fontSize = 14.sp,
            )
        }

        Column(
            Modifier.align(Alignment.BottomCenter).fillMaxWidth().background(Color.Black.copy(alpha = 0.35f)).navigationBarsPadding().padding(top = 12.dp, bottom = 20.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            // Photo or video, until a recording starts.
            Row(Modifier.padding(bottom = 16.dp).graphicsLayer { alpha = if (recording == null) 1f else 0f }, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                ModeChip("Photo", !video) { if (recording == null) video = false }
                ModeChip("Video", video) { if (recording == null) video = true }
            }
            Row(Modifier.fillMaxWidth().padding(horizontal = 32.dp), verticalAlignment = Alignment.CenterVertically) {
                Spacer(Modifier.size(48.dp))
                Spacer(Modifier.weight(1f))
                Shutter(video, recording != null) { if (video) toggleRecording() else takePhoto() }
                Spacer(Modifier.weight(1f))
                RoundButton(Ico.Refresh, if (front) "Use the back camera" else "Use the front camera", enabled = recording == null) { front = !front }
            }
        }
    }
}

/** White ring; inside, white for a photo, a red dot for a video that becomes a rounded square while it records. */
@Composable
private fun Shutter(video: Boolean, recording: Boolean, onClick: () -> Unit) {
    val inner by animateDpAsState(if (recording) 30.dp else 62.dp, label = "inner")
    val corner by animateFloatAsState(if (recording) 0.25f else 0.5f, label = "corner")
    Box(
        Modifier.size(78.dp).clip(CircleShape).background(Color.White.copy(alpha = 0.35f)).padding(4.dp).clip(CircleShape)
            .background(Color.Black.copy(alpha = 0.25f)).clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Box(Modifier.size(inner).clip(RoundedCornerShape(percent = (corner * 100).toInt())).background(if (video) Color(0xFFE5484D) else Color.White))
    }
}

@Composable
private fun ModeChip(label: String, on: Boolean, onClick: () -> Unit) {
    Text(
        label,
        Modifier.clip(RoundedCornerShape(50)).background(if (on) Color.White.copy(alpha = 0.22f) else Color.Transparent)
            .clickable(onClick = onClick).padding(horizontal = 16.dp, vertical = 7.dp),
        color = if (on) Color.White else Color.White.copy(alpha = 0.75f), fontSize = 14.sp, fontWeight = FontWeight.Medium,
    )
}

@Composable
private fun RoundButton(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, enabled: Boolean = true, onClick: () -> Unit) {
    Box(
        Modifier.size(48.dp).graphicsLayer { alpha = if (enabled) 1f else 0.4f }.clip(CircleShape).background(Color.Black.copy(alpha = 0.35f))
            .clickable(enabled = enabled, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) { Icon(icon, label, Modifier.size(24.dp), tint = Color.White) }
}
