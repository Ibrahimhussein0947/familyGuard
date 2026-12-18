package com.familyguard.child

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class SafetyRulesTest {
    // ---- domains ----
    @Test fun reducesAHostToItsDomain() {
        assertEquals("youtube.com", Domains.registrable("www.youtube.com"))
        assertEquals("youtube.com", Domains.registrable("Rr3---sn-abc.googlevideo.youtube.com."))
        assertEquals("example.co.uk", Domains.registrable("shop.example.co.uk"))
        assertEquals("example.co.uk", Domains.registrable("example.co.uk"))
    }

    @Test fun neverCountsIpsLocalNamesOrJunk() {
        assertNull(Domains.registrable("192.168.1.10"))
        assertNull(Domains.registrable("10.1.168.192.in-addr.arpa"))
        assertNull(Domains.registrable("printer.local"))
        assertNull(Domains.registrable("localhost"))
        assertNull(Domains.registrable(""))
        assertNull(Domains.registrable("bad_name.example.com"))
        assertNull(Domains.registrable("a".repeat(64) + ".com"))
    }

    @Test fun backgroundInfrastructureIsNotBrowsing() {
        assertNull(Domains.registrable("clients3.google.gstatic.com"))
        assertNull(Domains.registrable("firebaseinstallations.googleapis.com"))
        assertNull(Domains.registrable("d111.cloudfront.net"))
    }

    @Test fun everyCountedDomainPassesTheServersRule() {
        val server = Regex("^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}$")
        for (h in listOf("www.roblox.com", "m.facebook.com", "a.b.c.example.com.au", "news.bbc.co.uk", "xn--bcher-kva.example.org")) {
            val d = Domains.registrable(h)
            assertNotNull(h, d)
            assertTrue(d, server.matches(d!!))
        }
    }

    @Test fun categoriesAreKnownOrOther() {
        assertEquals("social", Domains.category("instagram.com"))
        assertEquals("video", Domains.category("youtube.com"))
        assertEquals("games", Domains.category("roblox.com"))
        assertEquals("education", Domains.category("wikipedia.org"))
        assertEquals("other", Domains.category("some-random-site.net"))
    }

    @Test fun counterCountsPerDayAndDomain() {
        val c = DomainCounter()
        c.add("2026-01-02", "www.youtube.com"); c.add("2026-01-02", "m.youtube.com"); c.add("2026-01-02", "api.roblox.com"); c.add("2026-01-03", "youtube.com")
        c.add("2026-01-02", "192.168.0.1"); c.add("2026-01-02", "x.gstatic.com") // not counted
        val s = c.snapshot()
        assertEquals(2, s["2026-01-02"]!!["youtube.com"])
        assertEquals(1, s["2026-01-02"]!!["roblox.com"])
        assertEquals(1, s["2026-01-03"]!!["youtube.com"])
        assertEquals(2, s["2026-01-02"]!!.size)
    }

    @Test fun entriesCarryOnlyDateDomainCategoryAndCount() {
        val c = DomainCounter()
        repeat(3) { c.add("2026-01-02", "www.instagram.com") }
        val e = c.entries()
        assertEquals(1, e.length())
        val o = e.getJSONObject(0)
        assertEquals(setOf("date", "domain", "category", "visits"), o.keys().asSequence().toSet())
        assertEquals("instagram.com", o.getString("domain")); assertEquals("social", o.getString("category")); assertEquals(3, o.getInt("visits"))
    }

    @Test fun entriesAreCappedAndBiggestFirst() {
        val c = DomainCounter()
        for (i in 1..600) repeat(1) { c.add("2026-01-02", "site$i.com") }
        repeat(5) { c.add("2026-01-02", "popular.com") }
        val e = c.entries(500)
        assertEquals(500, e.length())
        assertEquals("popular.com", e.getJSONObject(0).getString("domain"))
    }

    @Test fun retainDropsOldDaysAndLoadNeverLowersACount() {
        val c = DomainCounter()
        c.add("2026-01-01", "a.com"); c.add("2026-01-02", "b.com"); c.add("2026-01-02", "b.com")
        c.retain(setOf("2026-01-02"))
        assertNull(c.snapshot()["2026-01-01"])
        c.load(mapOf("2026-01-02" to mapOf("b.com" to 1)))
        assertEquals(2, c.snapshot()["2026-01-02"]!!["b.com"])
        c.load(mapOf("2026-01-02" to mapOf("b.com" to 9)))
        assertEquals(9, c.snapshot()["2026-01-02"]!!["b.com"])
    }

    // ---- SOS ----
    @Test fun sosBodyWithLocation() {
        val b = SosRules.body(30.06, 31.25, 12f, "  help  ")
        assertEquals(30.06, b.getDouble("latitude"), 0.0); assertEquals(31.25, b.getDouble("longitude"), 0.0)
        assertEquals(12.0, b.getDouble("accuracyM"), 0.0); assertEquals("help", b.getString("message"))
    }

    @Test fun sosWithoutLocationSendsNoCoordinates() {
        val b = SosRules.body(null, null, null, null)
        assertFalse(b.has("latitude")); assertFalse(b.has("longitude")); assertFalse(b.has("accuracyM")); assertFalse(b.has("message"))
    }

    @Test fun sosNeverSendsHalfALocationOrNonsense() {
        assertFalse(SosRules.body(30.0, null, null, null).has("latitude"))
        assertFalse(SosRules.body(null, 31.0, null, null).has("longitude"))
        assertFalse(SosRules.body(95.0, 31.0, 5f, null).has("latitude"))
        assertFalse(SosRules.body(30.0, 181.0, 5f, null).has("longitude"))
    }

    @Test fun sosMessageIsCappedAndBlankIsDropped() {
        assertEquals(200, SosRules.body(null, null, null, "x".repeat(500)).getString("message").length)
        assertFalse(SosRules.body(null, null, null, "   ").has("message"))
    }

    // ---- trusted contacts ----
    private val mum = TrustedRules.Contact("Mum", "+201001234567")
    private val nana = TrustedRules.Contact("Nana", "+442071838750")

    @Test fun numbersMatchWhateverTheirFormat() {
        assertTrue(TrustedRules.sameNumber("+20 100 123 4567", "+201001234567"))
        assertTrue(TrustedRules.sameNumber("0100-123-4567", "+201001234567"))
        assertTrue(TrustedRules.sameNumber("00201001234567", "+201001234567"))
        assertTrue(TrustedRules.sameNumber("(020) 7183 8750", "+442071838750"))
    }

    @Test fun differentNumbersAndShortCodesDoNotMatch() {
        assertFalse(TrustedRules.sameNumber("+201001234568", "+201001234567"))
        assertFalse(TrustedRules.sameNumber("12345", "12345")) // too short to trust a match
        assertFalse(TrustedRules.sameNumber("", "+201001234567"))
    }

    @Test fun modeOffAllowsEverything() {
        assertTrue(TrustedRules.allow(false, "+19998887777", emptyList(), false))
        assertTrue(TrustedRules.allow(false, null, emptyList(), false))
    }

    @Test fun modeOnAllowsOnlyListedNumbers() {
        assertTrue(TrustedRules.allow(true, "01001234567", listOf(mum, nana), false))
        assertFalse(TrustedRules.allow(true, "+19998887777", listOf(mum, nana), false))
        assertFalse(TrustedRules.allow(true, null, listOf(mum), false)) // hidden number
        assertFalse(TrustedRules.allow(true, "+201001234567", emptyList(), false))
    }

    @Test fun emergencyCallsAreAlwaysAllowed() {
        assertTrue(TrustedRules.allow(true, "112", emptyList(), true))
        assertTrue(TrustedRules.allow(true, null, emptyList(), true))
    }

    @Test fun readsTheSignedPolicyShape() {
        val p = JSONObject("""{"trustedContactsOnly":true,"trustedContacts":[{"name":"Mum","phone":"+201001234567"},{"name":"Nana","phone":"+442071838750"}]}""")
        val (on, list) = TrustedRules.fromPolicy(p)
        assertTrue(on); assertEquals(listOf(mum, nana), list)
        assertEquals(false to emptyList<TrustedRules.Contact>(), TrustedRules.fromPolicy(JSONObject("{}")))
        assertEquals(false to emptyList<TrustedRules.Contact>(), TrustedRules.fromPolicy(null))
    }
}
