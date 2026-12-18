package com.familyguard.child

/**
 * The pure rules behind the lost-phone features, kept free of Android APIs so they run in plain JVM unit tests.
 * Everything that touches the system (battery broadcast, speaker, notifications) lives in FindPhone.kt.
 */
object FindRules {
    const val LOW_BATTERY_PERCENT = 5
    /** While the phone stays at or below the low-battery level, say where it is at most this often. */
    const val FINAL_FIX_EVERY_MS = 30 * 60_000L
    /** While lost mode is on, report about this often (the sync pass itself runs every ~15 s). */
    const val LOST_FIX_EVERY_MS = 2 * 60_000L
    const val MIN_RING_S = 5
    const val MAX_RING_S = 60
    const val DEFAULT_RING_S = 30

    /** Battery level 0..100 from the raw Android values, or null when the system did not report a usable level. */
    fun percent(level: Int, scale: Int): Int? =
        if (level < 0 || scale <= 0) null else (level * 100L / scale).toInt().coerceIn(0, 100)

    /** Send one last "this is where I was" fix when the battery is nearly empty and not charging. Unknown battery never triggers it. */
    fun finalFixDue(percent: Int?, charging: Boolean?, lastSentAt: Long, now: Long): Boolean =
        percent != null && percent <= LOW_BATTERY_PERCENT && charging == false &&
            (lastSentAt <= 0 || now - lastSentAt >= FINAL_FIX_EVERY_MS || now < lastSentAt)

    /** A lost-mode fix is due when none was tried yet, or the last try is old enough (a clock that went backwards counts as due). */
    fun lostFixDue(lastTriedAt: Long, now: Long): Boolean =
        lastTriedAt <= 0 || now - lastTriedAt >= LOST_FIX_EVERY_MS || now < lastTriedAt

    /** Lost mode is on only while its end time is still ahead. The phone enforces this itself, so it ends even when offline. */
    fun lostActive(untilMs: Long, now: Long): Boolean = untilMs > now

    /** The server limits rings to 5..60 s; the phone clamps again so a bad payload can never ring for an hour. */
    fun ringSeconds(requested: Int?): Int = (requested ?: DEFAULT_RING_S).coerceIn(MIN_RING_S, MAX_RING_S)

    /**
     * Why a last fix is taken as the phone shuts down: only when the family turned location sharing on or lost mode is on,
     * exactly the same condition as any other location. Otherwise nothing is taken at all.
     */
    fun shutdownReason(sharing: Boolean, lost: Boolean): String? = if (sharing || lost) "SHUTDOWN" else null

    /** A fix saved at shutdown is sent at the next start. The server accepts fixes up to 7 days old; one from the future is a bad clock and is dropped. */
    fun shutdownFixUsable(capturedAt: Long, now: Long): Boolean = now - capturedAt in 0..(6 * 24 * 3600_000L)

    /**
     * Why a fix is being sent. The final low-battery fix wins, then lost mode, then the ordinary sharing update.
     * Null means nothing should be sent: sharing is off and lost mode is not on.
     */
    fun fixReason(sharing: Boolean, lost: Boolean, finalDue: Boolean): String? = when {
        !sharing && !lost -> null
        finalDue -> "LOW_BATTERY"
        lost -> "LOST_MODE"
        else -> "ROUTINE"
    }
}
