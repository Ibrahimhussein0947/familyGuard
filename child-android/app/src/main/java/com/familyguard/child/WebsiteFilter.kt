package com.familyguard.child

import java.nio.ByteBuffer

/**
 * Domain-level website rules, matched on DNS queries only (no URL/path visibility; DoH/private DNS in the browser can bypass it).
 *
 * Semantics: the most specific rule (longest matching domain suffix) wins; on a tie BLOCK wins.
 * If at least one ALLOW rule exists and nothing matches, the domain is blocked (allowlist mode).
 * With only BLOCK rules, anything unmatched is allowed.
 */
class WebsiteRules(rules: List<Pair<String, String>>) { // (mode "BLOCK"|"ALLOW", domain)
    private val block = HashSet<String>()
    private val allow = HashSet<String>()
    private val trust = HashSet<String>() // "allow despite protection": beats a category or AI block, but never turns on "only these websites"

    init {
        for ((mode, d) in rules) {
            val dom = d.trim().trim('.').lowercase()
            if (dom.isEmpty()) continue
            when (mode) { "ALLOW" -> allow.add(dom); "UNBLOCK" -> trust.add(dom); else -> block.add(dom) } // an unknown mode errs on the side of blocking
        }
    }

    val isEmpty get() = block.isEmpty() && allow.isEmpty()

    /** The parent allowed this name (or one of its parent domains) on purpose, by an allow rule or an "allow despite protection" rule. Either beats a category block, so a site blocked by mistake can be fixed. */
    fun isExplicitlyAllowed(host: String): Boolean {
        var s = host.trim().trim('.').lowercase()
        while (s.isNotEmpty()) {
            if (s in allow || s in trust) return true
            val dot = s.indexOf('.')
            if (dot < 0) return false
            s = s.substring(dot + 1)
        }
        return false
    }

    fun isBlocked(host: String): Boolean {
        val h = host.trim().trim('.').lowercase()
        if (h.isEmpty()) return false
        var bestBlock = -1
        var bestAllow = -1
        var s = h
        while (true) {
            if (bestBlock < 0 && s in block) bestBlock = s.length
            if (bestAllow < 0 && s in allow) bestAllow = s.length
            val dot = s.indexOf('.')
            if (dot < 0) break
            s = s.substring(dot + 1)
        }
        if (bestBlock < 0 && bestAllow < 0) return allow.isNotEmpty()
        return bestBlock >= bestAllow
    }
}

object Dns {
    /** Question name of a DNS query message (UDP payload), or null if it is not a plain single-question query. */
    fun queryName(dns: ByteArray, len: Int = dns.size): String? {
        if (len < 17) return null
        val b = ByteBuffer.wrap(dns, 0, len)
        val flags = b.getShort(2).toInt() and 0xFFFF
        if (flags and 0x8000 != 0) return null // a response, not a query
        if (b.getShort(4).toInt() and 0xFFFF < 1) return null
        var p = 12
        val sb = StringBuilder()
        while (true) {
            if (p >= len) return null
            val l = dns[p].toInt() and 0xFF
            if (l == 0) break
            if (l and 0xC0 != 0 || p + 1 + l > len) return null // compression pointers do not occur in a question
            if (sb.isNotEmpty()) sb.append('.')
            for (i in 1..l) sb.append((dns[p + i].toInt() and 0xFF).toChar())
            p += 1 + l
        }
        return sb.toString()
    }

    /** Turn a query into an NXDOMAIN response (keeps the id and question section). */
    fun nxdomain(query: ByteArray, len: Int = query.size): ByteArray {
        var p = 12
        while (p < len && query[p].toInt() != 0) p += (query[p].toInt() and 0xFF) + 1
        val end = minOf(len, p + 1 + 4) // root label + QTYPE + QCLASS
        val r = query.copyOfRange(0, end)
        r[2] = (0x80 or (query[2].toInt() and 0x01)).toByte() // QR=1, keep RD
        r[3] = 0x83.toByte() // RA=1, RCODE=3 (NXDOMAIN)
        r[4] = 0; r[5] = 1 // QDCOUNT = 1
        r[6] = 0; r[7] = 0; r[8] = 0; r[9] = 0; r[10] = 0; r[11] = 0 // no answer/authority/additional
        return r
    }
}
