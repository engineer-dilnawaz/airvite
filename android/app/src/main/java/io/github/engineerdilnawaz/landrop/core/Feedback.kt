package io.github.engineerdilnawaz.landrop.core

import io.ktor.client.plugins.timeout
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import kotlinx.serialization.Serializable

/** Where the laptops' hosts relay feedback to; this phone has its own internet, so it sends straight there. */
private const val FEEDBACK_URL = "https://landdrop.vercel.app/api/feedback"

@Serializable data class FeedbackDevice(val device: String, val os: String, val screen: String, val language: String)

/** Only what the person picked or typed, and the device details they were shown. No install id: nothing ties two sends together. */
@Serializable
data class Feedback(
    val kind: String,
    val area: String? = null,
    val frequency: String? = null,
    val tags: List<String>? = null,
    val message: String? = null,
    val email: String? = null,
    val device: FeedbackDevice,
    val version: String,
    // Set on every send: the wire format leaves out values equal to their defaults.
    val source: String,
    val platform: String,
    /** Set by AirVite Test, the beta, so its feedback is told apart. */
    val test: Boolean? = null,
)

/** Sends it; null when it arrived, otherwise words for a toast. */
suspend fun sendFeedback(feedback: Feedback): String? = runCatching {
    val res = Net.client.post(FEEDBACK_URL) {
        timeout { requestTimeoutMillis = 15_000; connectTimeoutMillis = 10_000 }
        setBody(Net.body(wire.encodeToString(Feedback.serializer(), feedback)))
    }
    when (res.status.value) {
        in 200..299 -> null
        429 -> "You have sent a few already. Try again in a while."
        else -> "Could not send that. Try again later."
    }
}.getOrElse { "Could not send that. Check this phone's internet and try again." }
