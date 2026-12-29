package com.familyguard.child

import org.json.JSONObject
import java.time.Instant
import java.time.ZoneId

/**
 * Call controls, the parts that need no Android: what the signed policy says, whether one call is let through, when quiet hours are on, and
 * how a call-log row becomes a report. Checked by unit tests. Emergency numbers are never blocked, whatever the policy says.
 */
data class CallPolicy(
    val blocked: List<TrustedRules.Contact>,
    val trustedOnly: Boolean,
    val trusted: List<TrustedRules.Contact>,
    val quiet: Quiet?,
    val schedules: List<Sched>,
    val logEnabled: Boolean,
) {
    class Quiet(val days: Int, val start: Int, val end: Int, val zone: ZoneId, val duringBedtime: Boolean, val duringSchool: Boolean)
    class Sched(val type: String, val days: Int, val start: Int, val end: Int, val zone: ZoneId)

    /** Whether the phone's call screening has anything to do. If not, the call-screening role is not needed. */
    val needsScreening get() = trustedOnly || blocked.isNotEmpty() || quiet != null

    companion object {
        val NONE = CallPolicy(emptyList(), false, emptyList(), null, emptyList(), false)

        fun fromPolicy(p: JSONObject?, deviceZone: ZoneId = ZoneId.systemDefault()): CallPolicy {
            if (p == null) return NONE
            val (trustedOnly, trusted) = TrustedRules.fromPolicy(p)
            val cc = p.optJSONObject("callControls")
            val blocked = cc?.optJSONArray("blockedNumbers")?.let { a ->
                (0 until a.length()).mapNotNull { i -> a.optJSONObject(i)?.let { TrustedRules.Contact(it.optString("name"), it.optString("phone")) } }
            } ?: emptyList()
            fun zone(s: String?) = try { ZoneId.of(s) } catch (e: Exception) { deviceZone }
            val q = cc?.optJSONObject("quiet")
            val quiet = if (q != null && q.optBoolean("enabled", false)) {
                val start = q.optInt("startMinute", 1320); val end = q.optInt("endMinute", 420)
                // a window with the same start and end would be "always" or "never": the server refuses it, and the phone ignores it too
                if (start == end || start !in 0..1439 || end !in 0..1439) null
                else Quiet(q.optInt("daysMask", 127), start, end, zone(q.optString("timezone")), q.optBoolean("duringBedtime", false), q.optBoolean("duringSchool", false))
            } else null
            val scheds = p.optJSONArray("schedules")?.let { a ->
                (0 until a.length()).mapNotNull { i ->
                    val s = a.optJSONObject(i) ?: return@mapNotNull null
                    if (!s.optBoolean("enabled", true) || s.optInt("startMinute") == s.optInt("endMinute")) null
                    else Sched(s.optString("type"), s.optInt("daysMask"), s.optInt("startMinute"), s.optInt("endMinute"), zone(s.optString("timezone")))
                }
            } ?: emptyList()
            return CallPolicy(blocked, trustedOnly, trusted, quiet, scheds, cc?.optBoolean("logEnabled", false) ?: false)
        }
    }
}

object CallRules {
    enum class Verdict(val reason: String?) { ALLOW(null), TRUSTED_ONLY("TRUSTED_ONLY"), BLOCKED_NUMBER("BLOCKED_NUMBER"), QUIET_HOURS("QUIET_HOURS") }

    /** The same window rule the screen-time engine uses: an overnight window belongs to the day it started on; Monday is bit 0. */
    fun inWindow(days: Int, start: Int, end: Int, zone: ZoneId, nowMs: Long): Boolean {
        val t = Instant.ofEpochMilli(nowMs).atZone(zone)
        val day = t.dayOfWeek.value - 1
        val minute = t.hour * 60 + t.minute
        fun on(d: Int) = days and (1 shl ((d + 7) % 7)) != 0
        return if (start < end) on(day) && minute >= start && minute < end
        else (on(day) && minute >= start) || (on(day - 1) && minute < end)
    }

    /** Quiet hours are on for the chosen window, and, if the parent chose so, while a bedtime or school schedule is on. */
    fun quietNow(p: CallPolicy, nowMs: Long): Boolean {
        val q = p.quiet ?: return false
        if (inWindow(q.days, q.start, q.end, q.zone, nowMs)) return true
        return p.schedules.any { s ->
            ((s.type == "BEDTIME" && q.duringBedtime) || (s.type == "SCHOOL" && q.duringSchool)) && inWindow(s.days, s.start, s.end, s.zone, nowMs)
        }
    }

    /**
     * Whether one call may go ahead. Order: emergency numbers always; then the young-child list (only approved numbers); then the blocklist
     * (both directions); then quiet hours, which stop calls coming in unless the number is one the parent approved. A hidden number is stopped
     * by the list and by quiet hours, because there is nothing to compare it with, and is not stopped by the blocklist alone.
     */
    fun decide(p: CallPolicy, number: String?, emergency: Boolean, incoming: Boolean, nowMs: Long): Verdict {
        if (emergency) return Verdict.ALLOW
        if (p.trustedOnly && (number.isNullOrBlank() || p.trusted.none { TrustedRules.sameNumber(number, it.phone) })) return Verdict.TRUSTED_ONLY
        if (!number.isNullOrBlank() && p.blocked.any { TrustedRules.sameNumber(number, it.phone) }) return Verdict.BLOCKED_NUMBER
        if (incoming && quietNow(p, nowMs) && (number.isNullOrBlank() || p.trusted.none { TrustedRules.sameNumber(number, it.phone) })) return Verdict.QUIET_HOURS
        return Verdict.ALLOW
    }

    /** Android's call-log type to what the server records. Voicemail and calls answered elsewhere are not reported. */
    fun direction(androidType: Int): String? = when (androidType) {
        1 -> "INCOMING"; 2 -> "OUTGOING"; 3 -> "MISSED"; 5 -> "REJECTED"; 6 -> "BLOCKED"; else -> null
    }

    /** One call-log row as the report the server accepts. A row without a number, a type we do not report, or a time in the future is dropped. */
    fun entry(number: String?, cachedName: String?, androidType: Int, dateMs: Long, durationSec: Long, nowMs: Long): JSONObject? {
        val dir = direction(androidType) ?: return null
        val n = number?.trim().orEmpty()
        if (n.isEmpty() || dateMs <= 0 || dateMs > nowMs + 60_000) return null
        val o = JSONObject().put("phone", n.take(32)).put("direction", dir).put("startedAtMs", dateMs).put("durationSec", durationSec.coerceIn(0, 86_400).toInt())
        cachedName?.trim()?.takeIf { it.isNotEmpty() }?.let { o.put("name", it.take(80)) }
        return o
    }

    /** Shown to the child so they know what their parent asked for. */
    fun describe(p: CallPolicy): List<String> {
        val out = ArrayList<String>()
        if (p.blocked.isNotEmpty()) out.add("Blocked by your parent or by you, ${p.blocked.size} number${if (p.blocked.size == 1) "" else "s"}: calls to and from them are rejected. Emergency numbers always work.")
        p.quiet?.let {
            val what = buildList { add("${PolicyEngine.clock(it.start)} to ${PolicyEngine.clock(it.end)}"); if (it.duringBedtime) add("bedtime"); if (it.duringSchool) add("school time") }.joinToString(", ")
            out.add("Call quiet hours are on ($what): calls coming in are rejected unless they are from a number your parent approved. Emergency numbers always work.")
        }
        return out
    }
}
