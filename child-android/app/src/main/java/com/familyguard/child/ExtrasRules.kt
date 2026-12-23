package com.familyguard.child

import org.json.JSONObject

/** Rules for the three family extras. No Android types, so they are unit-tested. */
object ExtrasRules {
    const val PRESSES = 4
    const val WINDOW_MS = 3_000L
    const val COOLDOWN_MS = 120_000L

    /** Counts power-button presses: each one switches the screen on or off. Feed it every switch. */
    class PressCounter {
        private val times = ArrayDeque<Long>()
        private var lastFired: Long? = null

        /** @return true when this press completes the danger pattern. */
        fun press(nowMs: Long): Boolean {
            times.addLast(nowMs)
            while (times.isNotEmpty() && nowMs - times.first() > WINDOW_MS) times.removeFirst()
            if (times.size < PRESSES) return false
            times.clear()
            val last = lastFired
            if (last != null && nowMs - last < COOLDOWN_MS) return false
            lastFired = nowMs
            return true
        }
    }

    fun sosPhone(policy: JSONObject?): String? =
        if (policy == null || policy.isNull("sosSmsPhone")) null else policy.optString("sosSmsPhone").ifBlank { null }

    /** Kept short so it fits one text message. */
    fun sosText(latitude: Double?, longitude: Double?): String =
        if (latitude == null || longitude == null) "FamilyGuard SOS: I need help. My location is not available."
        else "FamilyGuard SOS: I need help. https://maps.google.com/?q=%.5f,%.5f".format(java.util.Locale.US, latitude, longitude)

    fun quizEnabled(policy: JSONObject?): Boolean = policy?.optBoolean("quizEnabled", false) == true

    /** "Phone-free 7:00 PM to 8:00 PM. Sara kept it 5 of 7 days.", or null when the family has none. */
    fun phoneFreeLine(policy: JSONObject?): String? {
        val f = policy?.optJSONObject("phoneFree") ?: return null
        val parents = f.optJSONArray("parents")
        val who = (0 until (parents?.length() ?: 0)).map { parents!!.getJSONObject(it) }
            .joinToString("") { " ${it.optString("name")} kept it ${it.optInt("kept")} of ${it.optInt("answered")} days." }
        return "Family phone-free time, for parents too: ${PolicyEngine.clock(f.optInt("startMinute"))} to ${PolicyEngine.clock(f.optInt("endMinute"))}.$who"
    }
}
