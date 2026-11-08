package com.familyguard.child

import org.json.JSONObject
import java.time.Instant
import java.time.ZoneId

/** Why an app is currently covered by the block screen. */
data class Block(val code: String, val title: String, val detail: String)

/**
 * Decides, from the signed policy snapshot, whether the foreground app must be blocked right now.
 * Pure and deterministic (no Android types) so every rule is unit-tested.
 *
 * Rules enforced here: a PAUSE ("Pause now" from a guardian: everything except essentials until an end time), DEVICE / CATEGORY / APP daily limits (+ extra minutes granted today),
 * BEDTIME and SCHOOL schedules (everything except essentials is blocked), STUDY schedules (entertainment
 * categories are blocked), ENTERTAINMENT schedules (an ALLOWED window: once any enabled one exists, games/social/video
 * apps run only while the time falls inside at least one of them, and are blocked the rest of the time, including
 * days the windows do not cover). Website rules are handled by DnsFilterService.
 *
 * Limitations that are deliberate and documented: category limits only match apps whose own Android category
 * is games/social/video; limits use the device's local calendar day; 0 minutes means "no time at all".
 */
class PolicyEngine(policy: JSONObject?, private val deviceZone: ZoneId) {
    private class Limit(val scope: String, val category: String?, val pkg: String?, val weekday: Int, val weekend: Int)
    private class Sched(val type: String, val days: Int, val start: Int, val end: Int, val zone: ZoneId)

    private val limits = ArrayList<Limit>()
    private val schedules = ArrayList<Sched>()
    private val policyToday: String = policy?.optString("today") ?: ""
    private val extraMinutes: Int = policy?.optInt("extraMinutesToday", 0) ?: 0
    /** End of a guardian's pause, or 0. Compared with the caller's trusted clock, so a stale policy can never extend it. */
    private val pausedUntilMs: Long = policy?.takeIf { !it.isNull("pausedUntil") }?.optString("pausedUntil")
        ?.let { runCatching { Instant.parse(it).toEpochMilli() }.getOrNull() } ?: 0L

    init {
        policy?.optJSONArray("limits")?.let { a ->
            for (i in 0 until a.length()) {
                val l = a.getJSONObject(i)
                if (!l.optBoolean("enabled", true)) continue
                limits.add(Limit(
                    l.optString("scope"), l.optString("categoryKey").takeIf { !l.isNull("categoryKey") && it.isNotEmpty() },
                    l.optString("packageName").takeIf { !l.isNull("packageName") && it.isNotEmpty() },
                    l.optInt("weekdayMinutes"), l.optInt("weekendMinutes"),
                ))
            }
        }
        policy?.optJSONArray("schedules")?.let { a ->
            for (i in 0 until a.length()) {
                val s = a.getJSONObject(i)
                if (!s.optBoolean("enabled", true)) continue
                val start = s.optInt("startMinute"); val end = s.optInt("endMinute")
                if (start == end) continue
                val zone = try { ZoneId.of(s.optString("timezone")) } catch (e: Exception) { deviceZone }
                schedules.add(Sched(s.optString("type"), s.optInt("daysMask"), start, end, zone))
            }
        }
    }

    val hasRules get() = pausedUntilMs > 0 || limits.isNotEmpty() || schedules.any { it.type in ENFORCED_SCHEDULES }

    /** @return the reason `pkg` must be covered right now, or null if it may run. */
    fun check(
        pkg: String, nowMs: Long, usageMs: Map<String, Long>,
        categoryOf: (String) -> String?, isEssential: (String) -> Boolean,
    ): Block? {
        if (isEssential(pkg)) return null
        if (nowMs < pausedUntilMs) {
            return Block("PAUSED", "Paused by your parent", "This phone is paused until ${clock(Instant.ofEpochMilli(pausedUntilMs).atZone(deviceZone).let { it.hour * 60 + it.minute })}.")
        }
        val cat = categoryOf(pkg)

        for (s in schedules) {
            if (!active(s, nowMs)) continue
            when (s.type) {
                "BEDTIME" -> return Block("BEDTIME", "Bedtime", "This phone is paused until ${clock(s.end)}.")
                "SCHOOL" -> return Block("SCHOOL", "School time", "Apps are paused until ${clock(s.end)}.")
                "STUDY" -> if (cat in ENTERTAINMENT) return Block("STUDY", "Study time", "Games, social and video apps are paused until ${clock(s.end)}.")
            }
        }

        // Entertainment is an allowed window: outside every enabled window these apps are covered.
        val windows = schedules.filter { it.type == "ENTERTAINMENT" }
        if (windows.isNotEmpty() && cat in ENTERTAINMENT && windows.none { active(it, nowMs) }) {
            return Block("ENTERTAINMENT_WINDOW", "Not entertainment time", "Games, social and video apps are only allowed ${windows.joinToString(" and ") { "${clock(it.start)} to ${clock(it.end)}" }}.")
        }

        val local = Instant.ofEpochMilli(nowMs).atZone(deviceZone)
        val weekend = local.dayOfWeek.value >= 6
        // Extra time only counts for the day it was granted, so a stale snapshot cannot extend tomorrow.
        val extra = if (policyToday == local.toLocalDate().toString()) extraMinutes else 0

        val total = usageMs.filter { !isEssential(it.key) }.values.sum()
        for (l in limits) {
            val allowedMs = ((if (weekend) l.weekend else l.weekday) + extra) * 60_000L
            when (l.scope) {
                "DEVICE" -> if (total >= allowedMs) return Block("DAILY_LIMIT", "Daily limit reached", "You have used today's screen time.")
                "CATEGORY" -> if (cat != null && cat == l.category) {
                    val used = usageMs.filter { !isEssential(it.key) && categoryOf(it.key) == cat }.values.sum()
                    if (used >= allowedMs) return Block("CATEGORY_LIMIT", "Time's up for ${cat} apps", "You have used today's time for this kind of app.")
                }
                "APP" -> if (pkg == l.pkg && (usageMs[pkg] ?: 0L) >= allowedMs) {
                    return Block("APP_LIMIT", "App limit reached", "You have used today's time for this app.")
                }
            }
        }
        return null
    }

    /** Human-readable list of active rules for the child's own screen. */
    fun describe(): List<String> {
        val out = ArrayList<String>()
        if (pausedUntilMs > 0) { val t = Instant.ofEpochMilli(pausedUntilMs).atZone(deviceZone); out.add("Paused until ${clock(t.hour * 60 + t.minute)}") }
        for (l in limits) {
            val what = when (l.scope) { "DEVICE" -> "Daily screen time"; "CATEGORY" -> "${l.category} apps"; else -> l.pkg ?: "App" }
            out.add(if (l.weekday == l.weekend) "$what: ${mins(l.weekday)} a day" else "$what: ${mins(l.weekday)} on weekdays, ${mins(l.weekend)} on weekends")
        }
        for (s in schedules) {
            val name = when (s.type) { "BEDTIME" -> "Bedtime"; "SCHOOL" -> "School time"; "STUDY" -> "Study time"; "ENTERTAINMENT" -> "Games, social and video allowed"; else -> null } ?: continue
            out.add("$name: ${clock(s.start)} to ${clock(s.end)} (${dayNames(s.days)})")
        }
        return out
    }

    private fun active(s: Sched, nowMs: Long): Boolean {
        val t = Instant.ofEpochMilli(nowMs).atZone(s.zone)
        val day = t.dayOfWeek.value - 1 // 0 = Monday, as in the backend's days_mask
        val minute = t.hour * 60 + t.minute
        fun on(d: Int) = s.days and (1 shl ((d + 7) % 7)) != 0
        return if (s.start < s.end) on(day) && minute >= s.start && minute < s.end
        else (on(day) && minute >= s.start) || (on(day - 1) && minute < s.end) // overnight: belongs to the day it started
    }

    companion object {
        val ENTERTAINMENT = setOf("games", "social", "video")
        private val ENFORCED_SCHEDULES = setOf("BEDTIME", "SCHOOL", "STUDY", "ENTERTAINMENT")

        fun clock(minute: Int): String {
            val h = minute / 60; val m = minute % 60
            val h12 = if (h % 12 == 0) 12 else h % 12
            return "%d:%02d %s".format(h12, m, if (h < 12) "AM" else "PM")
        }
        private fun mins(m: Int) = if (m >= 60) "${m / 60}h" + (if (m % 60 != 0) " ${m % 60}m" else "") else "${m}m"
        private fun dayNames(mask: Int): String {
            if (mask == 127) return "every day"
            if (mask == 31) return "Mon-Fri"
            if (mask == 96) return "Sat-Sun"
            return listOf("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun").filterIndexed { i, _ -> mask and (1 shl i) != 0 }.joinToString(", ")
        }
    }
}
