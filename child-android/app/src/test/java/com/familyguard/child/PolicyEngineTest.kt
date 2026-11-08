package com.familyguard.child

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test
import java.time.ZoneId
import java.time.ZonedDateTime

class PolicyEngineTest {
    private val utc = ZoneId.of("UTC")
    private val MIN = 60_000L
    // 2030-01-07 is a Monday.
    private fun at(day: Int, h: Int, m: Int = 0) = ZonedDateTime.of(2030, 1, day, h, m, 0, 0, utc).toInstant().toEpochMilli()
    private val mon = 7; private val tue = 8; private val sat = 12

    private fun limit(scope: String, wd: Int, we: Int = wd, cat: String? = null, pkg: String? = null, enabled: Boolean = true) =
        JSONObject().put("scope", scope).put("categoryKey", cat ?: JSONObject.NULL).put("packageName", pkg ?: JSONObject.NULL)
            .put("weekdayMinutes", wd).put("weekendMinutes", we).put("enabled", enabled)

    private fun sched(type: String, days: Int, start: Int, end: Int, enabled: Boolean = true) =
        JSONObject().put("type", type).put("daysMask", days).put("startMinute", start).put("endMinute", end)
            .put("timezone", "UTC").put("enabled", enabled)

    private fun policy(today: String = "2030-01-07", extra: Int = 0, limits: List<JSONObject> = emptyList(), schedules: List<JSONObject> = emptyList()) =
        JSONObject().put("today", today).put("extraMinutesToday", extra)
            .put("limits", JSONArray(limits)).put("schedules", JSONArray(schedules))

    private val cats = mapOf("game.a" to "games", "chat.b" to "social", "khan.c" to "education")
    private fun check(p: JSONObject, pkg: String, now: Long, usage: Map<String, Long> = emptyMap()) =
        PolicyEngine(p, utc).check(pkg, now, usage, { cats[it] }, { it == "home.launcher" || it == "dialer.x" })

    @Test fun overnightBedtimeBlocksLateEveningAndEarlyMorning() {
        val p = policy(schedules = listOf(sched("BEDTIME", 127, 22 * 60, 7 * 60)))
        assertEquals("BEDTIME", check(p, "game.a", at(mon, 23))!!.code)
        assertEquals("BEDTIME", check(p, "khan.c", at(tue, 6, 30))!!.code)
        assertNull(check(p, "khan.c", at(tue, 8)))
        assertNull(check(p, "khan.c", at(mon, 21, 59)))
    }

    @Test fun overnightWindowBelongsToTheDayItStarted() {
        // Bedtime only starts on Friday night (bit 4): it runs into Saturday morning but not Sunday morning.
        val p = policy(schedules = listOf(sched("BEDTIME", 1 shl 4, 22 * 60, 7 * 60)))
        assertNotNull(check(p, "khan.c", at(sat, 6)))        // Saturday 06:00 (started Friday)
        assertNull(check(p, "khan.c", at(sat + 1, 6)))       // Sunday 06:00
        assertNull(check(p, "khan.c", at(mon, 23)))          // Monday night is not in the mask
    }

    @Test fun sameDayWindowEndIsExclusive() {
        val p = policy(schedules = listOf(sched("SCHOOL", 31, 8 * 60, 15 * 60)))
        assertNotNull(check(p, "khan.c", at(mon, 8)))
        assertNotNull(check(p, "khan.c", at(mon, 14, 59)))
        assertNull(check(p, "khan.c", at(mon, 15)))
        assertNull(check(p, "khan.c", at(sat, 10))) // weekend not in mask
    }

    // ENTERTAINMENT = an ALLOWED window for games/social/video (Mon 2030-01-07).
    private val ent = listOf(sched("ENTERTAINMENT", 31, 16 * 60, 18 * 60)) // Mon-Fri 4-6 PM

    @Test fun entertainmentIsAllowedInsideTheWindowOnly() {
        val p = policy(schedules = ent)
        assertNull(check(p, "game.a", at(mon, 16)))
        assertNull(check(p, "chat.b", at(mon, 17, 59)))
        val before = check(p, "game.a", at(mon, 15, 59))!!
        assertEquals("ENTERTAINMENT_WINDOW", before.code)
        assertEquals("Games, social and video apps are only allowed 4:00 PM to 6:00 PM.", before.detail)
        assertEquals("ENTERTAINMENT_WINDOW", check(p, "game.a", at(mon, 18))!!.code) // end is exclusive
        assertEquals("ENTERTAINMENT_WINDOW", check(p, "chat.b", at(mon, 23))!!.code)
    }

    @Test fun entertainmentWindowDoesNotAffectOtherAppsOrEssentials() {
        val p = policy(schedules = ent)
        assertNull(check(p, "khan.c", at(mon, 9)))      // education
        assertNull(check(p, "unknown.d", at(mon, 9)))   // no declared category: not guessed
        assertNull(check(p, "home.launcher", at(mon, 9))) // essentials always run
    }

    @Test fun daysNotInTheMaskAreOutsideTheWindow() {
        val p = policy(schedules = ent)
        assertEquals("ENTERTAINMENT_WINDOW", check(p, "game.a", at(sat, 17))!!.code) // Saturday is not in Mon-Fri
        val weekendOnly = policy(schedules = listOf(sched("ENTERTAINMENT", 96, 10 * 60, 12 * 60)))
        assertNull(check(weekendOnly, "game.a", at(sat, 11)))
        assertEquals("ENTERTAINMENT_WINDOW", check(weekendOnly, "game.a", at(mon, 11))!!.code) // blocked on weekdays too, by design
    }

    @Test fun anyOfSeveralWindowsAllowsEntertainment() {
        val p = policy(schedules = ent + sched("ENTERTAINMENT", 31, 20 * 60, 21 * 60))
        assertNull(check(p, "game.a", at(mon, 17)))
        assertEquals("ENTERTAINMENT_WINDOW", check(p, "game.a", at(mon, 19))!!.code)
        assertNull(check(p, "game.a", at(mon, 20, 30)))
        assertEquals("Games, social and video apps are only allowed 4:00 PM to 6:00 PM and 8:00 PM to 9:00 PM.", check(p, "game.a", at(mon, 19))!!.detail)
    }

    @Test fun overnightEntertainmentWindowSpansMidnight() {
        val p = policy(schedules = listOf(sched("ENTERTAINMENT", 127, 22 * 60, 1 * 60)))
        assertNull(check(p, "game.a", at(mon, 23)))
        assertNull(check(p, "game.a", at(tue, 0, 30)))
        assertEquals("ENTERTAINMENT_WINDOW", check(p, "game.a", at(tue, 2))!!.code)
    }

    @Test fun otherRulesStillWinInsideTheEntertainmentWindow() {
        val bedtime = policy(schedules = ent + sched("BEDTIME", 31, 16 * 60 + 30, 7 * 60))
        assertEquals("BEDTIME", check(bedtime, "game.a", at(mon, 17))!!.code)
        val study = policy(schedules = ent + sched("STUDY", 31, 16 * 60, 17 * 60))
        assertEquals("STUDY", check(study, "game.a", at(mon, 16, 30))!!.code)
        assertNull(check(study, "game.a", at(mon, 17, 30)))
        val limited = policy(limits = listOf(limit("APP", 30, pkg = "game.a")), schedules = ent)
        assertEquals("APP_LIMIT", check(limited, "game.a", at(mon, 17), mapOf("game.a" to 30 * MIN))!!.code)
    }

    @Test fun disabledOrEmptyEntertainmentWindowsMeanNoRestriction() {
        assertNull(check(policy(schedules = listOf(sched("ENTERTAINMENT", 31, 16 * 60, 18 * 60, enabled = false))), "game.a", at(mon, 9)))
        assertNull(check(policy(schedules = listOf(sched("ENTERTAINMENT", 31, 600, 600))), "game.a", at(mon, 9))) // zero-length is ignored
        assertNull(check(policy(), "game.a", at(mon, 9)))
    }

    @Test fun entertainmentWindowCountsAsARuleAndIsDescribed() {
        val engine = PolicyEngine(policy(schedules = ent), utc)
        assertEquals(true, engine.hasRules)
        assertEquals(listOf("Games, social and video allowed: 4:00 PM to 6:00 PM (Mon-Fri)"), engine.describe())
    }

    @Test fun studyBlocksEntertainmentOnly() {
        val p = policy(schedules = listOf(sched("STUDY", 31, 19 * 60, 21 * 60)))
        assertEquals("STUDY", check(p, "game.a", at(mon, 20))!!.code)
        assertEquals("STUDY", check(p, "chat.b", at(mon, 20))!!.code)
        assertNull(check(p, "khan.c", at(mon, 20)))
        assertNull(check(p, "unknown.d", at(mon, 20)))
    }

    @Test fun essentialsAreNeverBlocked() {
        val p = policy(limits = listOf(limit("DEVICE", 0)), schedules = listOf(sched("BEDTIME", 127, 0, 1439)))
        assertNull(check(p, "home.launcher", at(mon, 12)))
        assertNull(check(p, "dialer.x", at(mon, 12)))
    }

    @Test fun deviceLimitUsesWeekdayAndWeekendMinutes() {
        val p = policy(limits = listOf(limit("DEVICE", 60, 120)))
        val used = mapOf("khan.c" to 61 * MIN)
        assertEquals("DAILY_LIMIT", check(p, "khan.c", at(mon, 12), used)!!.code)
        assertNull(check(p, "khan.c", at(sat, 12), used)) // weekend allows 120
        assertNull(check(p, "khan.c", at(mon, 12), mapOf("khan.c" to 59 * MIN)))
    }

    @Test fun launcherTimeDoesNotCountTowardsDeviceLimit() {
        val p = policy(limits = listOf(limit("DEVICE", 60)))
        assertNull(check(p, "khan.c", at(mon, 12), mapOf("home.launcher" to 500 * MIN, "khan.c" to 10 * MIN)))
    }

    @Test fun extraMinutesExtendTheLimitOnlyForToday() {
        val used = mapOf("khan.c" to 61 * MIN)
        val granted = policy(extra = 30, limits = listOf(limit("DEVICE", 60)))
        assertNull(check(granted, "khan.c", at(mon, 12), used))
        assertNotNull(check(granted, "khan.c", at(tue, 12), used)) // snapshot is for Monday; Tuesday gets no bonus
        assertNotNull(check(policy(extra = 30, limits = listOf(limit("DEVICE", 60))), "khan.c", at(mon, 12), mapOf("khan.c" to 91 * MIN)))
    }

    @Test fun categoryLimitOnlyHitsThatCategoryAndSumsItsApps() {
        val p = policy(limits = listOf(limit("CATEGORY", 30, cat = "games")))
        val used = mapOf("game.a" to 20 * MIN, "game.z" to 20 * MIN)
        val local = PolicyEngine(p, utc)
        val cat = { s: String -> if (s.startsWith("game")) "games" else cats[s] }
        assertEquals("CATEGORY_LIMIT", local.check("game.a", at(mon, 12), used, cat, { false })!!.code)
        assertNull(local.check("khan.c", at(mon, 12), used, cat, { false }))
    }

    @Test fun appLimitOnlyHitsThatApp() {
        val p = policy(limits = listOf(limit("APP", 15, pkg = "chat.b")))
        val used = mapOf("chat.b" to 16 * MIN, "khan.c" to 16 * MIN)
        assertEquals("APP_LIMIT", check(p, "chat.b", at(mon, 12), used)!!.code)
        assertNull(check(p, "khan.c", at(mon, 12), used))
    }

    @Test fun disabledRulesAndBadSchedulesAreIgnored() {
        val p = policy(
            limits = listOf(limit("DEVICE", 0, enabled = false)),
            schedules = listOf(sched("BEDTIME", 127, 0, 1439, enabled = false), sched("BEDTIME", 127, 600, 600)),
        )
        assertNull(check(p, "khan.c", at(mon, 12), mapOf("khan.c" to 999 * MIN)))
        assertEquals(false, PolicyEngine(p, utc).hasRules)
    }

    @Test fun noPolicyMeansNoBlocking() {
        assertNull(PolicyEngine(null, utc).check("game.a", at(mon, 12), mapOf("game.a" to 1000 * MIN), { "games" }, { false }))
    }

    @Test fun describeAndClockFormatting() {
        val p = policy(limits = listOf(limit("DEVICE", 180, 240)), schedules = listOf(sched("BEDTIME", 127, 21 * 60 + 30, 6 * 60)))
        val d = PolicyEngine(p, utc).describe()
        assertEquals("Daily screen time: 3h on weekdays, 4h on weekends", d[0])
        assertEquals("Bedtime: 9:30 PM to 6:00 AM (every day)", d[1])
        assertEquals("12:00 AM", PolicyEngine.clock(0))
        assertEquals("12:15 PM", PolicyEngine.clock(12 * 60 + 15))
    }

    private fun paused(untilH: Int, untilM: Int = 0) = policy().put("pausedUntil", ZonedDateTime.of(2030, 1, mon, untilH, untilM, 0, 0, utc).toInstant().toString())

    @Test fun pauseCoversEverythingExceptEssentialsUntilItsEndTime() {
        val p = paused(15, 30)
        for (pkg in listOf("game.a", "khan.c", "unknown.app")) assertEquals("PAUSED", check(p, pkg, at(mon, 15, 29))!!.code)
        assertNull(check(p, "dialer.x", at(mon, 15, 0)))     // essentials always work, e.g. calling home
        assertNull(check(p, "khan.c", at(mon, 15, 30)))      // the end time is exclusive: it lifts by itself
        assertNull(check(p, "khan.c", at(mon, 16)))
        assertEquals("This phone is paused until 3:30 PM.", check(p, "khan.c", at(mon, 15))!!.detail)
    }

    @Test fun pauseAloneCountsAsARuleAndNullOrGarbageIsIgnored() {
        assertEquals(true, PolicyEngine(paused(15), utc).hasRules)
        assertEquals(false, PolicyEngine(policy().put("pausedUntil", JSONObject.NULL), utc).hasRules)
        assertEquals(false, PolicyEngine(policy().put("pausedUntil", "not a date"), utc).hasRules)
        assertNull(check(policy().put("pausedUntil", "not a date"), "khan.c", at(mon, 10)))
    }

    @Test fun pauseWinsOverOtherRulesButDoesNotRemoveThem() {
        val p = paused(15).put("schedules", JSONArray(listOf(sched("BEDTIME", 127, 22 * 60, 7 * 60))))
        assertEquals("PAUSED", check(p, "khan.c", at(mon, 14))!!.code)
        assertEquals("BEDTIME", check(p, "khan.c", at(mon, 23))!!.code) // pause is over, bedtime still applies
    }
}
