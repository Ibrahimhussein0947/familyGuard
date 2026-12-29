package com.familyguard.child

import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WebProtectionRulesTest {
    private fun lists(vararg p: Pair<WebCat, List<String>>) = CategoryLists.parse(JSONObject().put("categories", JSONObject().also { c -> p.forEach { (k, v) -> c.put(k.name, org.json.JSONArray(v)) } }))
    private val all = WebCat.values().toSet()

    @Test fun policyDefaultsToOffAndReadsTheSignedBlock() {
        assertEquals(WebProtectionPolicy.OFF, WebProtectionPolicy.fromPolicy(null))
        assertEquals(WebProtectionPolicy.OFF, WebProtectionPolicy.fromPolicy(JSONObject("{}"))) // an older server: nothing changes
        val p = WebProtectionPolicy.fromPolicy(JSONObject("""{"webProtection":{"adult":true,"gambling":false,"harmful":true,"dangerous":false,"safeSearch":true,"aiCheck":true}}"""))
        assertEquals(setOf(WebCat.ADULT, WebCat.HARMFUL), p.categories)
        assertTrue(p.blocking); assertTrue(p.needsFilter); assertTrue(p.aiCheck)
        assertFalse(WebProtectionPolicy(safeSearch = false, aiCheck = true).needsFilter) // AI alone blocks nothing, so it needs no tunnel
        assertTrue(WebProtectionPolicy(safeSearch = true).needsFilter)
    }

    @Test fun listsMatchTheNameAndItsParentDomainsOnlyForEnabledCategories() {
        val l = lists(WebCat.ADULT to listOf("bad.example"), WebCat.GAMBLING to listOf("bet.example"))
        assertEquals(WebCat.ADULT, l.categoryOf("bad.example", all))
        assertEquals(WebCat.ADULT, l.categoryOf("www.cdn.BAD.example.", all))
        assertNull(l.categoryOf("notbad.example", all)) // a suffix of the text is not a parent domain
        assertNull(l.categoryOf("bet.example", setOf(WebCat.ADULT))) // gambling is not switched on
        assertEquals(WebCat.GAMBLING, l.categoryOf("bet.example", setOf(WebCat.GAMBLING)))
        assertNull(l.categoryOf("", all)); assertNull(l.categoryOf("bad.example", emptySet()))
    }

    @Test fun anEmptyListStillCountsAsLoaded() {
        val l = lists(WebCat.HARMFUL to emptyList())
        assertTrue(l.loaded(WebCat.HARMFUL)); assertFalse(l.loaded(WebCat.ADULT))
    }

    @Test fun aiVerdictsBlockOnlyConfidentCategoriesThatAreSwitchedOn() {
        val ai = AiVerdicts()
        ai.put("lucky.example", WebCat.GAMBLING); ai.put("fine.example", null)
        assertEquals(WebCat.GAMBLING, ai.categoryOf("www.lucky.example", setOf(WebCat.GAMBLING)))
        assertNull(ai.categoryOf("lucky.example", setOf(WebCat.ADULT)))
        assertNull(ai.categoryOf("fine.example", all))
        assertTrue(ai.known("fine.example")); assertFalse(ai.known("never.example"))
    }

    @Test fun aiCacheForgetsTheOldestWhenFullAndIgnoresJunkWhenLoading() {
        val ai = AiVerdicts(max = 2)
        ai.put("a.example", WebCat.ADULT); ai.put("b.example", WebCat.ADULT); ai.put("c.example", WebCat.ADULT)
        assertFalse(ai.known("a.example")); assertTrue(ai.known("c.example"))
        val loaded = AiVerdicts(); loaded.load(mapOf("x.example" to "ADULT", "y.example" to "NONE", "z.example" to "DROP TABLE"))
        assertTrue(loaded.known("x.example")); assertTrue(loaded.known("y.example")); assertFalse(loaded.known("z.example"))
    }

    @Test fun queueAsksOncePerHourAndNeverExceedsTheHourlyLimit() {
        val q = AiQueue(perHour = 3, batch = 2)
        assertTrue(q.offer("a.example", 0)); assertFalse(q.offer("a.example", 1)) // already waiting
        assertTrue(q.offer("b.example", 2)); assertTrue(q.offer("c.example", 3))
        assertFalse(q.offer("d.example", 4)) // limit of 3 new names an hour
        assertEquals(listOf("a.example", "b.example"), q.take(10))
        assertFalse(q.offer("a.example", 20)) // asked a moment ago
        assertTrue(q.offer("d.example", AiQueue.HOUR + 5)) // a new hour
        q.giveBack(listOf("a.example"))
        assertTrue("c.example" in q.take(AiQueue.HOUR + 6) + q.take(AiQueue.HOUR + 7))
    }

    @Test fun blockCounterReportsTheBusiestFirstAndForgetsOnlyWhatWasSent() {
        val b = BlockCounter()
        b.add("a.example", WebCat.ADULT); b.add("a.example", WebCat.ADULT); b.add("b.example", WebCat.GAMBLING)
        val sent = b.entries()
        assertEquals("a.example", sent.getJSONObject(0).getString("domain")); assertEquals(2, sent.getJSONObject(0).getInt("count"))
        b.add("c.example", WebCat.ADULT) // arrives while the report is in flight
        b.clearReported(sent)
        val rest = b.entries()
        assertEquals(1, rest.length()); assertEquals("c.example", rest.getJSONObject(0).getString("domain"))
    }

    @Test fun safeSearchTargetsTheRightEnginesAndNothingElse() {
        assertEquals("forcesafesearch.google.com", SafeSearch.target("www.google.com"))
        assertEquals("forcesafesearch.google.com", SafeSearch.target("www.google.co.uk"))
        assertEquals("forcesafesearch.google.com", SafeSearch.target("google.com."))
        assertEquals("strict.bing.com", SafeSearch.target("www.bing.com"))
        assertEquals("restrict.youtube.com", SafeSearch.target("m.youtube.com"))
        assertEquals("safe.duckduckgo.com", SafeSearch.target("duckduckgo.com"))
        assertNull(SafeSearch.target("mail.google.com")); assertNull(SafeSearch.target("evilgoogle.com")); assertNull(SafeSearch.target("example.com"))
    }

    @Test fun dnsRewriteBuildsAnAnswerThatKeepsTheQuestionAndCarriesTheAddresses() {
        val q = DnsRewrite.buildQuery("www.google.com", 0x1234)
        assertEquals("www.google.com", Dns.queryName(q)); assertEquals(DnsRewrite.TYPE_A, DnsRewrite.queryType(q))
        val ip = byteArrayOf(216.toByte(), 239.toByte(), 38, 120)
        val r = DnsRewrite.reply(q, listOf(ip))
        assertEquals(0x12, r[0].toInt()); assertEquals(0x34, r[1].toInt()) // same id
        assertEquals(0x80, r[2].toInt() and 0x80) // is a response
        assertEquals(0, r[3].toInt() and 0x0F) // no error
        assertEquals(1, r[7].toInt()) // one answer
        val parsed = DnsRewrite.parseA(r)
        assertEquals(1, parsed.size); assertArrayEquals(ip, parsed[0])
        assertEquals(0, DnsRewrite.parseA(DnsRewrite.reply(q, emptyList())).size) // an empty answer is valid
    }

    @Test fun parseAIgnoresErrorsAndTruncatedMessages() {
        val q = DnsRewrite.buildQuery("example.com", 1)
        assertTrue(DnsRewrite.parseA(Dns.nxdomain(q)).isEmpty())
        val good = DnsRewrite.reply(q, listOf(byteArrayOf(1, 2, 3, 4)))
        for (cut in 0 until good.size) DnsRewrite.parseA(good.copyOf(cut)) // must never throw
        assertEquals(-1, DnsRewrite.queryType(ByteArray(5)))
    }

    @Test fun secureDnsServicesAreRecognisedWithTheirSubdomains() {
        for (h in listOf("dns.google", "chrome.cloudflare-dns.com", "DNS.Quad9.net.", "abc123.dns.nextdns.io", "use-application-dns.net")) assertTrue(h, SecureDns.isService(h))
        for (h in listOf("google.com", "www.google.com", "quad9.net", "notdns.google", "dns.google.example.com")) assertFalse(h, SecureDns.isService(h))
    }
}
