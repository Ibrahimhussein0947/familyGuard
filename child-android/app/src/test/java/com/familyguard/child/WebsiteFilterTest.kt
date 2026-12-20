package com.familyguard.child

import org.junit.Assert.*
import org.junit.Test

class WebsiteFilterTest {
    private fun rules(vararg r: Pair<String, String>) = WebsiteRules(r.toList())

    @Test fun blockCoversSubdomains() {
        val r = rules("BLOCK" to "example.com")
        assertTrue(r.isBlocked("example.com"))
        assertTrue(r.isBlocked("WWW.Example.com."))
        assertFalse(r.isBlocked("notexample.com"))
        assertFalse(r.isBlocked("other.org"))
    }

    @Test fun specificAllowBeatsParentBlock() {
        val r = rules("BLOCK" to "example.com", "ALLOW" to "school.example.com")
        assertTrue(r.isBlocked("example.com"))
        assertFalse(r.isBlocked("school.example.com"))
        assertFalse(r.isBlocked("a.school.example.com"))
    }

    @Test fun allowDespiteProtectionOverridesProtectionButNeverTurnsOnOnlyTheseSites() {
        val r = rules("UNBLOCK" to "fine.example")
        assertTrue(r.isExplicitlyAllowed("fine.example")); assertTrue(r.isExplicitlyAllowed("www.fine.example"))
        assertFalse(r.isExplicitlyAllowed("other.example"))
        assertFalse(r.isBlocked("other.example")) // not "only these websites": everything else still opens
        assertFalse(r.isBlocked("fine.example"))
        assertTrue(r.isEmpty) // by itself it needs no tunnel
        assertTrue(rules("ALLOW" to "a.com").isExplicitlyAllowed("sub.a.com"))
        assertTrue(rules("BLOCK" to "a.com", "UNBLOCK" to "a.com").isBlocked("a.com")) // an explicit block still wins
    }

    @Test fun tieBlockWins() {
        assertTrue(rules("BLOCK" to "a.com", "ALLOW" to "a.com").isBlocked("a.com"))
    }

    @Test fun allowlistModeBlocksEverythingElse() {
        val r = rules("ALLOW" to "khanacademy.org")
        assertFalse(r.isBlocked("www.khanacademy.org"))
        assertTrue(r.isBlocked("youtube.com"))
    }

    @Test fun emptyRulesAllowAll() {
        assertTrue(rules().isEmpty)
        assertFalse(rules().isBlocked("anything.com"))
    }

    private fun query(name: String): ByteArray {
        val out = java.io.ByteArrayOutputStream()
        out.write(byteArrayOf(0x12, 0x34, 0x01, 0x00, 0, 1, 0, 0, 0, 0, 0, 0))
        for (l in name.split('.')) { out.write(l.length); out.write(l.toByteArray()) }
        out.write(0); out.write(byteArrayOf(0, 1, 0, 1))
        return out.toByteArray()
    }

    @Test fun parsesQueryName() {
        assertEquals("www.example.com", Dns.queryName(query("www.example.com")))
    }

    @Test fun ignoresResponsesAndGarbage() {
        val q = query("a.com"); q[2] = (q[2].toInt() or 0x80).toByte()
        assertNull(Dns.queryName(q))
        assertNull(Dns.queryName(ByteArray(5)))
    }

    @Test fun nxdomainResponse() {
        val q = query("bad.com")
        val r = Dns.nxdomain(q)
        assertEquals(0x12, r[0].toInt()); assertEquals(0x34, r[1].toInt())
        assertTrue(r[2].toInt() and 0x80 != 0)      // QR
        assertEquals(3, r[3].toInt() and 0x0F)       // RCODE NXDOMAIN
        assertEquals(q.size, r.size)                 // question echoed, nothing else
    }
}
