package com.familyguard.child

import org.json.JSONArray
import org.json.JSONObject
import java.security.MessageDigest

/**
 * Remote camera, the parts that need no Android: reading a request, deciding whether the phone may act on it, telling a request that is
 * already running from one that was cut short, and the history the child can read. Everything here is checked by unit tests.
 */
enum class CaptureKind { PHOTO, VIDEO }
enum class Facing { FRONT, BACK }

data class CaptureRequest(val kind: CaptureKind, val facing: Facing, val seconds: Int, val by: String) {
    companion object {
        const val MIN_SECONDS = 3
        const val MAX_SECONDS = 60
        const val DEFAULT_SECONDS = 10

        /** @return null when the payload is not something this phone understands; it is then refused, never guessed at. */
        fun parse(type: String, payload: JSONObject?, allowedMax: Int): CaptureRequest? {
            payload ?: return null
            val kind = when (type) { "CAPTURE_PHOTO" -> CaptureKind.PHOTO; "RECORD_VIDEO" -> CaptureKind.VIDEO; else -> return null }
            if (payload.optString("kind") != kind.name) return null
            val facing = runCatching { Facing.valueOf(payload.optString("facing")) }.getOrNull() ?: return null
            val cap = minOf(allowedMax, MAX_SECONDS).coerceAtLeast(MIN_SECONDS)
            val seconds = if (kind == CaptureKind.VIDEO) payload.optInt("seconds", DEFAULT_SECONDS).coerceIn(MIN_SECONDS, cap) else 0
            val by = payload.optString("requestedBy").trim().take(40).ifBlank { "A guardian" }
            return CaptureRequest(kind, facing, seconds, by)
        }
    }
}

/** What the signed policy says about the feature. Off when missing, so an old or unsigned policy never switches it on. */
object RemoteCameraPolicy {
    fun enabled(policy: JSONObject?): Boolean = policy?.optJSONObject("remoteCamera")?.optBoolean("enabled", false) == true
    fun maxSeconds(policy: JSONObject?): Int = (policy?.optJSONObject("remoteCamera")?.optInt("maxVideoSeconds", 15) ?: 15).coerceIn(5, CaptureRequest.MAX_SECONDS)
}

object CaptureGate {
    /** @return null when the phone may open the camera now, otherwise the reason code that is sent back to the parent. */
    fun refusal(policyEnabled: Boolean, consent: Boolean, permission: Boolean, hasFront: Boolean, hasBack: Boolean, facing: Facing): String? = when {
        !consent -> "CONSENT_OFF" // the child's own switch comes first: it is the child's phone
        !policyEnabled -> "FEATURE_OFF"
        !permission -> "CAMERA_PERMISSION_MISSING"
        facing == Facing.FRONT && !hasFront -> "NO_FRONT_CAMERA"
        facing == Facing.BACK && !hasBack -> "NO_BACK_CAMERA"
        else -> null
    }
}

/** The same request is offered again on every sync pass until it is finished, so a running capture must not be started twice. */
object CaptureGuard {
    enum class Verdict { START, IN_PROGRESS, INTERRUPTED }
    const val SLACK_MS = 90_000L // upload and waiting for the child to tap, on top of the recording itself

    fun decide(startedAt: Long?, now: Long, seconds: Int): Verdict = when {
        startedAt == null -> Verdict.START
        now - startedAt < seconds * 1000L + SLACK_MS -> Verdict.IN_PROGRESS
        else -> Verdict.INTERRUPTED // it began but never reported back: the app was stopped, so say so instead of silently retrying
    }
}

data class HistoryEntry(val at: Long, val kind: CaptureKind, val facing: Facing, val by: String, val outcome: String) {
    fun toJson(): JSONObject = JSONObject().put("at", at).put("kind", kind.name).put("facing", facing.name).put("by", by).put("outcome", outcome)
    companion object {
        fun fromJson(o: JSONObject): HistoryEntry? = runCatching {
            HistoryEntry(o.getLong("at"), CaptureKind.valueOf(o.getString("kind")), Facing.valueOf(o.getString("facing")), o.optString("by", "A guardian"), o.optString("outcome", ""))
        }.getOrNull()
    }
}

/** What the child can read: who asked, what, when, and what came of it. Newest first, capped. */
object CaptureHistory {
    const val MAX = 30

    fun add(stored: String?, e: HistoryEntry): String {
        val old = read(stored)
        return JSONArray((listOf(e) + old).take(MAX).map { it.toJson() }).toString()
    }

    fun read(stored: String?): List<HistoryEntry> {
        if (stored.isNullOrBlank()) return emptyList()
        val a = runCatching { JSONArray(stored) }.getOrNull() ?: return emptyList()
        return (0 until a.length()).mapNotNull { HistoryEntry.fromJson(a.getJSONObject(it)) }
    }

    fun line(e: HistoryEntry, time: String): String {
        val what = (if (e.kind == CaptureKind.PHOTO) "photo" else "video") + " with the " + (if (e.facing == Facing.FRONT) "front" else "back") + " camera"
        val result = when {
            e.outcome == "SENT" -> "sent to your family"
            e.outcome.startsWith("FAILED:") -> "not done (" + reason(e.outcome.removePrefix("FAILED:")) + ")"
            else -> e.outcome
        }
        return "$time  ${e.by} asked for a $what: $result"
    }

    fun reason(code: String): String = when (code) {
        "CONSENT_OFF" -> "the remote camera was off on this phone"
        "FEATURE_OFF" -> "your parent had turned it off"
        "CAMERA_PERMISSION_MISSING" -> "camera permission is off"
        "NO_FRONT_CAMERA", "NO_BACK_CAMERA" -> "no such camera"
        "BLOCKED_BY_ANDROID" -> "Android did not open the camera"
        "STOPPED_BY_CHILD" -> "you stopped it"
        "UPLOAD_FAILED" -> "it could not be sent"
        "INTERRUPTED" -> "the app was interrupted"
        "CAMERA_IN_USE" -> "the camera was busy"
        else -> code.lowercase().replace('_', ' ')
    }
}

object Hex {
    fun sha256(bytes: ByteArray): String = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
}
