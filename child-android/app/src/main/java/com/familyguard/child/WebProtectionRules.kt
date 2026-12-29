package com.familyguard.child

import org.json.JSONObject
import java.nio.ByteBuffer
import java.util.concurrent.ConcurrentHashMap

/**
 * Internet protection rules. Pure Kotlin (no Android types) so they are unit tested on a desktop.
 *
 * What this can see and block: website NAMES in DNS lookups, nothing else. A category is a statement about a domain, not about a page.
 * It cannot see inside HTTPS, so it never claims to detect harmful page content; it blocks known-bad and AI-identified sites.
 */
enum class WebCat { ADULT, GAMBLING, HARMFUL, DANGEROUS }

/** The parent's switches, read from the signed policy. A policy with no such block (an older server) means everything is off. */
data class WebProtectionPolicy(
    val adult: Boolean = false, val gambling: Boolean = false, val harmful: Boolean = false, val dangerous: Boolean = false,
    val safeSearch: Boolean = false, val aiCheck: Boolean = false,
) {
    val categories: Set<WebCat>
        get() = buildSet {
            if (adult) add(WebCat.ADULT); if (gambling) add(WebCat.GAMBLING); if (harmful) add(WebCat.HARMFUL); if (dangerous) add(WebCat.DANGEROUS)
        }
    val blocking get() = categories.isNotEmpty()
    /** Whether the DNS filter tunnel has to run for this part of the policy. */
    val needsFilter get() = blocking || safeSearch

    companion object {
        val OFF = WebProtectionPolicy()
        fun fromPolicy(policy: JSONObject?): WebProtectionPolicy {
            val o = policy?.optJSONObject("webProtection") ?: return OFF
            return WebProtectionPolicy(o.optBoolean("adult"), o.optBoolean("gambling"), o.optBoolean("harmful"), o.optBoolean("dangerous"), o.optBoolean("safeSearch"), o.optBoolean("aiCheck"))
        }
    }
}

/** Domains by category, matched on the name and every parent domain (so ads.bad.com matches bad.com). */
class CategoryLists(private val sets: Map<WebCat, Set<String>>) {
    /** The server sent a list for this category (it may be empty). That, not its size, is what "protection is ready" means. */
    fun loaded(c: WebCat) = sets.containsKey(c)
    val size get() = sets.values.sumOf { it.size }

    fun categoryOf(host: String, enabled: Set<WebCat>): WebCat? {
        var s = host.trim().trim('.').lowercase()
        if (s.isEmpty() || enabled.isEmpty()) return null
        while (true) {
            for (c in enabled) if (sets[c]?.contains(s) == true) return c
            val dot = s.indexOf('.')
            if (dot < 0) return null
            s = s.substring(dot + 1)
        }
    }

    companion object {
        val EMPTY = CategoryLists(emptyMap())
        /** The server's `{"version":..,"categories":{"ADULT":[..]}}`. Unknown category names are ignored. */
        fun parse(body: JSONObject): CategoryLists {
            val cats = body.optJSONObject("categories") ?: return EMPTY
            val m = HashMap<WebCat, Set<String>>()
            for (c in WebCat.values()) {
                val a = cats.optJSONArray(c.name) ?: continue
                val set = HashSet<String>(a.length() * 2)
                for (i in 0 until a.length()) set.add(a.getString(i).lowercase())
                m[c] = set
            }
            return CategoryLists(m)
        }
    }
}

/** What the server's AI said about domains, remembered on the phone. NONE means "looked, nothing to block". */
class AiVerdicts(private val max: Int = 3000) {
    private val map = ConcurrentHashMap<String, String>()
    private val order = java.util.concurrent.ConcurrentLinkedQueue<String>()

    fun put(domain: String, cat: WebCat?) {
        if (map.put(domain, cat?.name ?: NONE) == null) order.add(domain)
        while (map.size > max) order.poll()?.let { map.remove(it) } ?: break
    }
    fun known(domain: String) = map.containsKey(domain)
    fun load(saved: Map<String, String>) { for ((d, v) in saved) if (v == NONE || WebCat.values().any { it.name == v }) { if (map.put(d, v) == null) order.add(d) } }
    fun snapshot(): Map<String, String> = HashMap(map)

    fun categoryOf(host: String, enabled: Set<WebCat>): WebCat? {
        var s = host.trim().trim('.').lowercase()
        while (true) {
            val v = map[s]
            if (v != null && v != NONE) { val c = WebCat.valueOf(v); if (c in enabled) return c }
            val dot = s.indexOf('.')
            if (dot < 0) return null
            s = s.substring(dot + 1)
        }
    }
    companion object { const val NONE = "NONE" }
}

/**
 * Which unknown domains get sent for an AI check. A name is offered at most once an hour and at most [perHour] new names go out
 * in an hour, so a busy browser cannot turn into a stream of requests. Only the bare registrable domain is ever queued.
 */
class AiQueue(private val perHour: Int = 200, private val batch: Int = 20) {
    private val pending = LinkedHashSet<String>()
    private val askedAt = HashMap<String, Long>()
    private var windowStart = 0L
    private var windowCount = 0

    @Synchronized fun offer(domain: String, now: Long): Boolean {
        if (now - windowStart >= HOUR) { windowStart = now; windowCount = 0 }
        val last = askedAt[domain]
        if (last != null && now - last < HOUR) return false
        if (domain in pending || windowCount >= perHour) return false
        pending.add(domain); windowCount++
        return true
    }
    @Synchronized fun take(now: Long): List<String> {
        val out = pending.take(batch)
        out.forEach { pending.remove(it); askedAt[it] = now }
        if (askedAt.size > 5000) askedAt.entries.removeAll { now - it.value >= HOUR }
        return out
    }
    /** Put names back after a failed request (they were already counted, so this cannot exceed the hourly limit). */
    @Synchronized fun giveBack(domains: List<String>) { pending.addAll(domains); domains.forEach { askedAt.remove(it) } }
    @Synchronized fun size() = pending.size
    companion object { const val HOUR = 3_600_000L }
}

/** Blocked lookups waiting to be reported to the parent. Counts only; the server sends one alert per category per day. */
class BlockCounter {
    private val counts = HashMap<Pair<String, WebCat>, Int>()
    @Synchronized fun add(domain: String, cat: WebCat) { val k = domain to cat; counts[k] = minOf((counts[k] ?: 0) + 1, 100_000) }
    @Synchronized fun isEmpty() = counts.isEmpty()
    /** Up to [max] entries (the busiest first) in the shape the server takes. */
    @Synchronized fun entries(max: Int = 50): org.json.JSONArray {
        val arr = org.json.JSONArray()
        counts.entries.sortedByDescending { it.value }.take(max).forEach { (k, n) -> arr.put(JSONObject().put("domain", k.first).put("category", k.second.name).put("count", n)) }
        return arr
    }
    @Synchronized fun clearReported(sent: org.json.JSONArray) {
        for (i in 0 until sent.length()) { val o = sent.getJSONObject(i); counts.remove(o.getString("domain") to WebCat.valueOf(o.getString("category"))) }
    }
}

/** Forces safe search by answering lookups for search engines with the engines' own safe-search addresses. */
object SafeSearch {
    private val google = Regex("^(www\\.)?google\\.[a-z]{2,3}(\\.[a-z]{2})?$")
    private val fixed = mapOf(
        "bing.com" to "strict.bing.com", "www.bing.com" to "strict.bing.com",
        "youtube.com" to "restrict.youtube.com", "www.youtube.com" to "restrict.youtube.com", "m.youtube.com" to "restrict.youtube.com",
        "youtubei.googleapis.com" to "restrict.youtube.com", "youtube.googleapis.com" to "restrict.youtube.com", "www.youtube-nocookie.com" to "restrict.youtube.com",
        "duckduckgo.com" to "safe.duckduckgo.com", "www.duckduckgo.com" to "safe.duckduckgo.com",
    )
    /** The name to resolve instead of [host], or null when the host is not a search engine we can switch. */
    fun target(host: String): String? {
        val h = host.trim().trim('.').lowercase()
        if (google.matches(h)) return "forcesafesearch.google.com"
        return fixed[h]
    }
}

/**
 * Well-known "secure DNS" (DNS over HTTPS) services. A browser that uses one looks names up without the filter seeing them.
 * The browser first has to look up the service's own name, so refusing that sends it back to the phone's ordinary DNS.
 * This is a list of the common ones, not all of them, and it cannot stop a browser that reaches a service by its address.
 */
object SecureDns {
    private val services = listOf(
        "use-application-dns.net", // Firefox turns its own secure DNS off when this name does not resolve
        "dns.google", "cloudflare-dns.com", "one.one.one.one", "dns.quad9.net", "dns9.quad9.net", "dns10.quad9.net", "dns11.quad9.net",
        "doh.opendns.com", "doh.familyshield.opendns.com", "doh.cleanbrowsing.org", "dns.nextdns.io",
        "dns.adguard.com", "dns.adguard-dns.com", "unfiltered.adguard-dns.com", "dns.mullvad.net", "freedns.controld.com",
    )
    /** True for a listed service or a name under it. */
    fun isService(host: String): Boolean {
        val h = host.trim().trim('.').lowercase()
        return services.any { h == it || h.endsWith(".$it") }
    }
}

/** DNS message pieces needed to rewrite an answer. Plain UDP DNS only. */
object DnsRewrite {
    const val TYPE_A = 1

    /** The QTYPE of the (single) question, or -1. */
    fun queryType(dns: ByteArray, len: Int = dns.size): Int {
        var p = 12
        while (p < len && dns[p].toInt() != 0) p += (dns[p].toInt() and 0xFF) + 1
        if (p + 5 > len) return -1
        return ((dns[p + 1].toInt() and 0xFF) shl 8) or (dns[p + 2].toInt() and 0xFF)
    }

    /** A standard recursive query for [name], type A. */
    fun buildQuery(name: String, id: Int): ByteArray {
        val b = ByteBuffer.allocate(12 + name.length + 2 + 4)
        b.putShort(id.toShort()); b.putShort(0x0100.toShort()); b.putShort(1); b.putShort(0); b.putShort(0); b.putShort(0)
        for (label in name.split('.')) { b.put(label.length.toByte()); b.put(label.toByteArray(Charsets.US_ASCII)) }
        b.put(0); b.putShort(TYPE_A.toShort()); b.putShort(1)
        return b.array().copyOf(b.position())
    }

    /** The IPv4 addresses in a DNS response's answer section (CNAME chains are followed implicitly: only A records are collected). */
    /** A filtering resolver answers 0.0.0.0 for a name it blocks. */
    fun isNullRouted(ips: List<ByteArray>) = ips.isNotEmpty() && ips.all { ip -> ip.all { it == 0.toByte() } }

    fun parseA(resp: ByteArray, len: Int = resp.size): List<ByteArray> {
        if (len < 12) return emptyList()
        val rcode = resp[3].toInt() and 0x0F
        if (rcode != 0) return emptyList()
        val qd = ((resp[4].toInt() and 0xFF) shl 8) or (resp[5].toInt() and 0xFF)
        val an = ((resp[6].toInt() and 0xFF) shl 8) or (resp[7].toInt() and 0xFF)
        var p = 12
        fun skipName(): Boolean {
            while (true) {
                if (p >= len) return false
                val l = resp[p].toInt() and 0xFF
                if (l == 0) { p++; return true }
                if (l and 0xC0 == 0xC0) { p += 2; return true }
                p += 1 + l
            }
        }
        repeat(qd) { if (!skipName()) return emptyList(); p += 4 }
        val out = ArrayList<ByteArray>()
        repeat(an) {
            if (!skipName() || p + 10 > len) return out
            val type = ((resp[p].toInt() and 0xFF) shl 8) or (resp[p + 1].toInt() and 0xFF)
            val rdlen = ((resp[p + 8].toInt() and 0xFF) shl 8) or (resp[p + 9].toInt() and 0xFF)
            p += 10
            if (p + rdlen > len) return out
            if (type == TYPE_A && rdlen == 4) out.add(resp.copyOfRange(p, p + 4))
            p += rdlen
        }
        return out
    }

    private fun questionEnd(query: ByteArray, len: Int): Int {
        var p = 12
        while (p < len && query[p].toInt() != 0) p += (query[p].toInt() and 0xFF) + 1
        return minOf(len, p + 1 + 4)
    }

    /** A response to [query] (keeping its id and question) that answers with [ips]; an empty list is a valid "no data" answer. */
    fun reply(query: ByteArray, ips: List<ByteArray>, ttl: Int = 300, len: Int = query.size): ByteArray {
        val end = questionEnd(query, len)
        val b = ByteBuffer.allocate(end + ips.size * 16)
        b.put(query, 0, end)
        val a = b.array()
        a[2] = (0x80 or (query[2].toInt() and 0x01)).toByte() // QR=1, keep RD
        a[3] = 0x80.toByte() // RA=1, RCODE=0
        a[4] = 0; a[5] = 1
        a[6] = (ips.size shr 8).toByte(); a[7] = ips.size.toByte()
        a[8] = 0; a[9] = 0; a[10] = 0; a[11] = 0
        for (ip in ips) {
            b.put(0xC0.toByte()); b.put(0x0C) // the question name
            b.putShort(TYPE_A.toShort()); b.putShort(1); b.putInt(ttl); b.putShort(4); b.put(ip)
        }
        return b.array().copyOf(b.position())
    }
}
