package com.familyguard.child

import org.json.JSONArray
import org.json.JSONObject

/**
 * Pure rules for the safety features (browsing counts, SOS, trusted contacts). No Android APIs, so they run in plain JVM
 * unit tests. Nothing here ever sees a URL path, a page title, a search or a message: the browsing counter is fed bare
 * DNS host names only, and is reduced to a domain and a category on the phone before anything is stored or sent.
 */
object Domains {
    // Second-level public suffixes, so shop.example.co.uk counts as example.co.uk and not co.uk. Not the full public-suffix list.
    private val twoPart = setOf("co.uk", "org.uk", "ac.uk", "gov.uk", "com.au", "net.au", "org.au", "co.nz", "co.jp", "co.in", "co.za", "co.il",
        "com.br", "com.mx", "com.ar", "com.tr", "com.eg", "com.sa", "com.sg", "com.hk", "com.cn", "com.pk", "com.ng", "com.ua")
    private val labelOk = Regex("^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$")
    private val tldOk = Regex("^[a-z]{2,63}$")

    /** Background traffic that says nothing about what the child looked at (system, ad, CDN and telemetry hosts). */
    private val infra = setOf("googleapis.com", "gstatic.com", "gvt1.com", "gvt2.com", "android.com", "googleusercontent.com", "app-measurement.com",
        "cloudfront.net", "akamaiedge.net", "akamai.net", "akadns.net", "edgekey.net", "fastly.net", "doubleclick.net", "googlesyndication.com",
        "googletagmanager.com", "google-analytics.com", "crashlytics.com", "firebaseio.com", "samsungcloudsolution.com", "miui.com", "xiaomi.com")

    /** The domain a DNS host name belongs to, or null when it should not be counted at all (IPs, local names, infrastructure, junk). */
    fun registrable(host: String): String? {
        val h = host.trim().trim('.').lowercase()
        if (h.isEmpty() || h.length > 253) return null
        val labels = h.split('.')
        if (labels.size < 2 || labels.any { !labelOk.matches(it) } || !tldOk.matches(labels.last())) return null
        if (h.endsWith(".arpa") || h.endsWith(".local") || h.endsWith(".lan") || h.endsWith(".internal")) return null
        val last2 = labels.takeLast(2).joinToString(".")
        val d = if (last2 in twoPart && labels.size >= 3) labels.takeLast(3).joinToString(".") else last2
        return if (d in infra) null else d
    }

    private val categories: Map<String, Set<String>> = mapOf(
        "social" to setOf("instagram.com", "tiktok.com", "facebook.com", "snapchat.com", "x.com", "twitter.com", "reddit.com", "discord.com", "whatsapp.com", "telegram.org", "pinterest.com", "tumblr.com"),
        "video" to setOf("youtube.com", "youtu.be", "netflix.com", "twitch.tv", "disneyplus.com", "primevideo.com", "vimeo.com", "dailymotion.com"),
        "games" to setOf("roblox.com", "minecraft.net", "epicgames.com", "steampowered.com", "fortnite.com", "ea.com", "supercell.com", "mojang.com", "playstation.com", "xbox.com"),
        "education" to setOf("wikipedia.org", "khanacademy.org", "duolingo.com", "coursera.org", "edx.org", "britannica.com", "classroom.google.com", "quizlet.com", "kahoot.it"),
        "search" to setOf("google.com", "bing.com", "duckduckgo.com", "yahoo.com", "ecosia.org"),
        "shopping" to setOf("amazon.com", "ebay.com", "aliexpress.com", "temu.com", "shein.com", "noon.com", "jumia.com"),
        "news" to setOf("bbc.com", "cnn.com", "aljazeera.com", "nytimes.com", "reuters.com"),
    )

    /** A coarse category for the parent's summary. Unknown domains are "other"; nothing is guessed from the name. */
    fun category(domain: String): String = categories.entries.firstOrNull { domain in it.value }?.key ?: "other"
}

/** Counts DNS lookups per local day and domain. Thread-safe: the DNS filter thread adds, the sync thread reads. */
class DomainCounter {
    private val counts = HashMap<String, HashMap<String, Int>>() // date -> domain -> lookups

    @Synchronized fun add(date: String, host: String) {
        val d = Domains.registrable(host) ?: return
        val day = counts.getOrPut(date) { HashMap() }
        day[d] = minOf((day[d] ?: 0) + 1, 100_000) // the server caps one entry at 100 000
    }

    /** Drop days older than the ones in [keep]. */
    @Synchronized fun retain(keep: Set<String>) { counts.keys.retainAll(keep) }

    @Synchronized fun snapshot(): Map<String, Map<String, Int>> = counts.mapValues { it.value.toMap() }

    @Synchronized fun load(saved: Map<String, Map<String, Int>>) {
        for ((date, m) in saved) for ((d, n) in m) { val day = counts.getOrPut(date) { HashMap() }; day[d] = maxOf(day[d] ?: 0, n) }
    }

    /** The server accepts at most 500 entries per request, and counts only ever grow there, so re-sending is safe. */
    fun entries(max: Int = 500): JSONArray {
        val out = ArrayList<Triple<String, String, Int>>()
        for ((date, m) in snapshot()) for ((d, n) in m) out.add(Triple(date, d, n))
        val arr = JSONArray()
        for ((date, d, n) in out.sortedByDescending { it.third }.take(max)) {
            arr.put(JSONObject().put("date", date).put("domain", d).put("category", Domains.category(d)).put("visits", n))
        }
        return arr
    }
}

object SosRules {
    const val MAX_MESSAGE = 200

    /** The SOS request body. Latitude and longitude go together or not at all; the message is trimmed and capped. */
    fun body(latitude: Double?, longitude: Double?, accuracyM: Float?, message: String?): JSONObject {
        val b = JSONObject()
        if (latitude != null && longitude != null && latitude in -90.0..90.0 && longitude in -180.0..180.0) {
            b.put("latitude", latitude).put("longitude", longitude)
            accuracyM?.let { b.put("accuracyM", it.toDouble()) }
        }
        message?.trim()?.takeIf { it.isNotEmpty() }?.let { b.put("message", it.take(MAX_MESSAGE)) }
        return b
    }
}

/** Trusted-contacts mode: which phone numbers the child may call. Emergency numbers are always allowed. */
object TrustedRules {
    data class Contact(val name: String, val phone: String)

    private fun digits(n: String) = n.filter { it.isDigit() }

    /**
     * Numbers arrive in many shapes (+20 100 123 4567, 0100-123-4567, 00201001234567), and a phone may show a call without a
     * country code, so numbers are compared by their last 9 digits. Shorter than 7 digits never matches, so a short code
     * cannot accidentally match somebody's number.
     */
    fun sameNumber(a: String, b: String): Boolean {
        val x = digits(a); val y = digits(b)
        if (x.length < 7 || y.length < 7) return false
        val n = minOf(9, x.length, y.length)
        return x.takeLast(n) == y.takeLast(n)
    }

    /** Allow when the mode is off, the call is an emergency call, or the number is on the list. A hidden number is not allowed while the mode is on. */
    fun allow(enabled: Boolean, number: String?, contacts: List<Contact>, emergency: Boolean): Boolean {
        if (!enabled || emergency) return true
        if (number.isNullOrBlank()) return false
        return contacts.any { sameNumber(number, it.phone) }
    }

    fun fromPolicy(policy: JSONObject?): Pair<Boolean, List<Contact>> {
        if (policy == null) return false to emptyList()
        val enabled = policy.optBoolean("trustedContactsOnly", false)
        val arr = policy.optJSONArray("trustedContacts") ?: return enabled to emptyList()
        val list = (0 until arr.length()).mapNotNull { i -> arr.optJSONObject(i)?.let { Contact(it.optString("name"), it.optString("phone")) } }
        return enabled to list
    }
}
