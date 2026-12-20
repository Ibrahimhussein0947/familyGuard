package com.familyguard.child

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.time.ZoneId
import java.time.ZonedDateTime

class CallRulesTest {
    private val utc = ZoneId.of("UTC")
    // 2026-03-04 is a Wednesday
    private fun at(h: Int, m: Int = 0, day: Int = 4) = ZonedDateTime.of(2026, 3, day, h, m, 0, 0, utc).toInstant().toEpochMilli()

    private fun policy(extra: String = "") = CallPolicy.fromPolicy(JSONObject("""{"trustedContactsOnly":false,"trustedContacts":[{"name":"Dad","phone":"+201001234567"}],"schedules":[],"callControls":{"blockedNumbers":[],"quiet":{"enabled":false},"logEnabled":false}$extra}"""), utc)

    @Test fun `nothing is blocked when no rule is on`() {
        val p = policy()
        assertFalse(p.needsScreening)
        assertEquals(CallRules.Verdict.ALLOW, CallRules.decide(p, "+201112223334", false, true, at(12)))
        assertEquals(CallRules.Verdict.ALLOW, CallRules.decide(p, null, false, true, at(12)))
    }

    @Test fun `a blocked number is rejected both ways and written however it shows up`() {
        val p = CallPolicy.fromPolicy(JSONObject("""{"callControls":{"blockedNumbers":[{"name":"Spam","phone":"+201112223334"}]}}"""), utc)
        assertTrue(p.needsScreening)
        assertEquals(CallRules.Verdict.BLOCKED_NUMBER, CallRules.decide(p, "01112223334", false, true, at(12)))
        assertEquals(CallRules.Verdict.BLOCKED_NUMBER, CallRules.decide(p, "+20 111 222 3334", false, false, at(12)))
        assertEquals(CallRules.Verdict.ALLOW, CallRules.decide(p, "+201112223335", false, true, at(12)))
        assertEquals(CallRules.Verdict.ALLOW, CallRules.decide(p, null, false, true, at(12))) // hidden numbers are not caught by a blocklist alone
    }

    @Test fun `emergency numbers always go through, whatever the rules`() {
        val p = CallPolicy.fromPolicy(JSONObject("""{"trustedContactsOnly":true,"trustedContacts":[],"callControls":{"blockedNumbers":[{"name":"x","phone":"+201112223334"}],"quiet":{"enabled":true,"daysMask":127,"startMinute":0,"endMinute":1439,"timezone":"UTC"}}}"""), utc)
        assertEquals(CallRules.Verdict.ALLOW, CallRules.decide(p, "+201112223334", true, true, at(12)))
        assertEquals(CallRules.Verdict.ALLOW, CallRules.decide(p, "122", true, false, at(12)))
    }

    @Test fun `trusted-only mode still works as before and wins over the blocklist`() {
        val p = CallPolicy.fromPolicy(JSONObject("""{"trustedContactsOnly":true,"trustedContacts":[{"name":"Dad","phone":"+201001234567"}]}"""), utc)
        assertEquals(CallRules.Verdict.ALLOW, CallRules.decide(p, "01001234567", false, true, at(12)))
        assertEquals(CallRules.Verdict.TRUSTED_ONLY, CallRules.decide(p, "+201112223334", false, true, at(12)))
        assertEquals(CallRules.Verdict.TRUSTED_ONLY, CallRules.decide(p, null, false, true, at(12)))
    }

    @Test fun `quiet hours stop incoming calls except from approved numbers, and never outgoing ones`() {
        val p = CallPolicy.fromPolicy(JSONObject("""{"trustedContacts":[{"name":"Dad","phone":"+201001234567"}],"callControls":{"quiet":{"enabled":true,"daysMask":127,"startMinute":1320,"endMinute":420,"timezone":"UTC"}}}"""), utc)
        assertTrue(p.needsScreening)
        assertEquals(CallRules.Verdict.QUIET_HOURS, CallRules.decide(p, "+201112223334", false, true, at(23)))
        assertEquals(CallRules.Verdict.QUIET_HOURS, CallRules.decide(p, "+201112223334", false, true, at(3)))   // after midnight still belongs to the evening window
        assertEquals(CallRules.Verdict.QUIET_HOURS, CallRules.decide(p, null, false, true, at(23)))
        assertEquals(CallRules.Verdict.ALLOW, CallRules.decide(p, "01001234567", false, true, at(23)))          // Dad
        assertEquals(CallRules.Verdict.ALLOW, CallRules.decide(p, "+201112223334", false, false, at(23)))       // the child calling out
        assertEquals(CallRules.Verdict.ALLOW, CallRules.decide(p, "+201112223334", false, true, at(12)))        // daytime
        assertEquals(CallRules.Verdict.ALLOW, CallRules.decide(p, "+201112223334", false, true, at(7, 0)))      // the window ends at 07:00
    }

    @Test fun `quiet hours follow the chosen days and the overnight rule`() {
        // Wednesdays only (bit 2); 22:00 to 07:00
        val p = CallPolicy.fromPolicy(JSONObject("""{"callControls":{"quiet":{"enabled":true,"daysMask":4,"startMinute":1320,"endMinute":420,"timezone":"UTC"}}}"""), utc)
        assertEquals(CallRules.Verdict.QUIET_HOURS, CallRules.decide(p, "+201112223334", false, true, at(23, 0, 4)))  // Wed night
        assertEquals(CallRules.Verdict.QUIET_HOURS, CallRules.decide(p, "+201112223334", false, true, at(3, 0, 5)))   // Thu early morning: belongs to Wed
        assertEquals(CallRules.Verdict.ALLOW, CallRules.decide(p, "+201112223334", false, true, at(23, 0, 5)))        // Thu night: not a chosen day
        assertEquals(CallRules.Verdict.ALLOW, CallRules.decide(p, "+201112223334", false, true, at(3, 0, 4)))         // Wed early morning belongs to Tue
    }

    @Test fun `quiet hours can also follow the bedtime and school schedules`() {
        val j = """{"schedules":[{"type":"SCHOOL","daysMask":31,"startMinute":480,"endMinute":900,"timezone":"UTC","enabled":true},{"type":"BEDTIME","daysMask":127,"startMinute":1260,"endMinute":360,"timezone":"UTC","enabled":true}],"callControls":{"quiet":{"enabled":true,"daysMask":127,"startMinute":60,"endMinute":120,"timezone":"UTC","duringSchool":true,"duringBedtime":false}}}"""
        val p = CallPolicy.fromPolicy(JSONObject(j), utc)
        assertEquals(CallRules.Verdict.QUIET_HOURS, CallRules.decide(p, "+201112223334", false, true, at(10)))   // school on a Wednesday
        assertEquals(CallRules.Verdict.ALLOW, CallRules.decide(p, "+201112223334", false, true, at(22)))          // bedtime is not selected
        assertEquals(CallRules.Verdict.QUIET_HOURS, CallRules.decide(p, "+201112223334", false, true, at(1, 30)))  // the custom window
        assertEquals(CallRules.Verdict.ALLOW, CallRules.decide(p, "+201112223334", false, true, at(10, 0, 7)))     // Saturday: no school
    }

    @Test fun `a quiet window with the same start and end is ignored rather than blocking all day`() {
        val p = CallPolicy.fromPolicy(JSONObject("""{"callControls":{"quiet":{"enabled":true,"daysMask":127,"startMinute":600,"endMinute":600,"timezone":"UTC"}}}"""), utc)
        assertNull(p.quiet)
        assertEquals(CallRules.Verdict.ALLOW, CallRules.decide(p, "+201112223334", false, true, at(10)))
    }

    @Test fun `a policy with nothing in it means no rules`() {
        assertFalse(CallPolicy.fromPolicy(null).needsScreening)
        assertFalse(CallPolicy.fromPolicy(JSONObject("{}")).needsScreening)
        assertFalse(CallPolicy.fromPolicy(JSONObject("""{"callControls":{"blockedNumbers":[]}}""")).needsScreening)
    }

    @Test fun `call-log rows become reports only for the kinds the server records`() {
        val now = 1_800_000_000_000
        assertEquals("INCOMING", CallRules.entry("+201112223334", null, 1, now - 1000, 42, now)!!.getString("direction"))
        assertEquals("MISSED", CallRules.entry("+201112223334", "Teacher", 3, now - 1000, 0, now)!!.getString("direction"))
        assertEquals("Teacher", CallRules.entry("+201112223334", " Teacher ", 3, now - 1000, 0, now)!!.getString("name"))
        assertFalse(CallRules.entry("+201112223334", "", 3, now - 1000, 0, now)!!.has("name"))
        assertNull(CallRules.entry("+201112223334", null, 4, now - 1000, 0, now)) // voicemail
        assertNull(CallRules.entry("", null, 1, now - 1000, 0, now))               // no number
        assertNull(CallRules.entry("+201112223334", null, 1, now + 3_600_000, 0, now)) // in the future
        assertEquals(86_400, CallRules.entry("+201112223334", null, 2, now - 1000, 9_999_999, now)!!.getInt("durationSec"))
    }

    @Test fun `the child is told in words what is on`() {
        assertTrue(CallRules.describe(policy()).isEmpty())
        val p = CallPolicy.fromPolicy(JSONObject("""{"callControls":{"blockedNumbers":[{"name":"a","phone":"+201112223334"}],"quiet":{"enabled":true,"daysMask":127,"startMinute":1320,"endMinute":420,"timezone":"UTC","duringSchool":true}}}"""), utc)
        val lines = CallRules.describe(p)
        assertEquals(2, lines.size)
        assertTrue(lines[0].contains("1 number:"))
        assertTrue(lines[1].contains("10:00 PM to 7:00 AM") && lines[1].contains("school time"))
    }
}
