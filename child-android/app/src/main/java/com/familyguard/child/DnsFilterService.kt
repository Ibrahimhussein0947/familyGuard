package com.familyguard.child

import android.content.Context
import android.content.Intent
import android.net.VpnService
import android.os.ParcelFileDescriptor
import java.io.FileInputStream
import java.io.FileOutputStream
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.URL
import java.nio.ByteBuffer
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import javax.net.ssl.HttpsURLConnection

/**
 * Local DNS-only VPN: only traffic to the virtual DNS address enters the tunnel, so no other traffic is touched or
 * inspected. Queries for blocked domains get NXDOMAIN; the rest are forwarded to a real resolver.
 * Android shows its own persistent "VPN active" indicator, and the user must approve the VPN once (VpnService.prepare).
 */
class DnsFilterService : VpnService() {
    @Volatile private var tun: ParcelFileDescriptor? = null
    @Volatile private var thread: Thread? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) { shutdown(); stopSelf(); return START_NOT_STICKY }
        if (tun != null && tunCut != cutting) shutdown() // the data limit was reached or lifted: rebuild the tunnel the other way
        if (tun == null) {
            if (!cutting && !filterNeeded()) { stopSelf(); return START_NOT_STICKY }
            start()
        }
        return START_STICKY
    }

    private fun filterNeeded(): Boolean {
        val policy = Store.policy(this)
        return !rulesFromPolicy(policy).isEmpty || WebProtectionPolicy.fromPolicy(policy).needsFilter
    }

    private fun start() {
        val cut = cutting
        val fd = try {
            val b = Builder().addAddress(VPN_ADDR, 32).setBlocking(true)
            if (cut) {
                // Data limit reached: every app's traffic enters the tunnel and goes nowhere. FamilyGuard stays outside it.
                b.setSession("FamilyGuard data limit")
                    .addAddress(VPN_ADDR6, 128)
                    .addRoute("0.0.0.0", 0)
                    .addRoute("::", 0)
                    .addDisallowedApplication(packageName)
            } else {
                // FamilyGuard itself stays outside, so it can always reach the family's server even if a network blocks the resolver.
                b.setSession("FamilyGuard website filter").addDnsServer(VIRTUAL_DNS).addRoute(VIRTUAL_DNS, 32).addDisallowedApplication(packageName)
            }
            b.establish()
        } catch (e: Exception) { null }
        if (fd == null) { Store.log(this, "website filter: VPN could not be established"); stopSelf(); return }
        tun = fd
        tunCut = cut
        running = true
        thread = Thread({ if (cut) drop(fd) else loop(fd) }, "dns-filter").also { it.isDaemon = true; it.start() }
        Store.log(this, if (cut) "data limit tunnel started" else "website filter started")
    }

    /** Read and throw away, so blocked packets do not pile up. */
    private fun drop(fd: ParcelFileDescriptor) {
        val input = FileInputStream(fd.fileDescriptor)
        val buf = ByteArray(32767)
        try {
            while (!Thread.currentThread().isInterrupted) if (input.read(buf) < 0) break
        } catch (_: Exception) {
        }
    }

    private fun loop(fd: ParcelFileDescriptor) {
        val input = FileInputStream(fd.fileDescriptor)
        val output = FileOutputStream(fd.fileDescriptor)
        val buf = ByteArray(32767)
        // Lookups wait on the network, so several run at once; the rules are still applied here, one packet at a time.
        val lookups = Executors.newFixedThreadPool(8)
        try {
            while (!Thread.currentThread().isInterrupted) {
                val n = input.read(buf)
                if (n <= 0) continue
                handlePacket(buf, n, lookups, output)
            }
        } catch (_: Exception) {
        } finally { lookups.shutdownNow() }
    }

    private fun handlePacket(buf: ByteArray, n: Int, lookups: ExecutorService, out: FileOutputStream) {
        if (n < 28 || (buf[0].toInt() shr 4) != 4 || buf[9].toInt() != 17) return // IPv4 UDP only
        val ihl = (buf[0].toInt() and 0x0F) * 4
        val dstPort = ((buf[ihl + 2].toInt() and 0xFF) shl 8) or (buf[ihl + 3].toInt() and 0xFF)
        if (dstPort != 53 || n < ihl + 8 + 12) return
        val dnsLen = n - ihl - 8
        val dns = buf.copyOfRange(ihl + 8, ihl + 8 + dnsLen)
        val name = Dns.queryName(dns)
        if (name != null) { Browsing.record(name); WebProtection.noteLookup(name) } // counted per domain and category on the phone; the name itself is not stored
        val byRule = name != null && rules.isBlocked(name)
        // A parent's own "allow" rule beats a category block, so a site blocked by mistake can be fixed.
        val category = if (name != null && !byRule && !rules.isExplicitlyAllowed(name)) WebProtection.categoryOf(name) else null
        val request = buf.copyOfRange(0, ihl + 8) // the addresses and ports the answer goes back to
        fun send(reply: ByteArray?) {
            if (reply != null) synchronized(out) { runCatching { out.write(buildResponse(request, ihl, reply)) } }
        }
        when {
            byRule -> { Store.log(this, "website blocked: $name"); send(Dns.nxdomain(dns)) }
            // Not a category block, so no alert to the parent: apps ask for these on their own.
            name != null && WebProtection.policy.needsFilter && SecureDns.isService(name) && !rules.isExplicitlyAllowed(name) -> send(Dns.nxdomain(dns))
            category != null -> {
                Store.log(this, "web protection blocked (${category.name.lowercase()}): $name")
                WebProtection.blocks.add(Domains.registrable(name!!) ?: name, category)
                send(Dns.nxdomain(dns))
            }
            else -> lookups.execute { send(safeSearchReply(dns, name) ?: lookUp(dns, name)) }
        }
    }

    /**
     * With adult websites blocked, names are looked up at a family resolver, which knows far more such sites than any list here.
     * It is asked over HTTPS, which also works on networks that block outside DNS servers, and there is deliberately no fall back to
     * an unfiltered resolver. A parent's own "allow" rule skips the filter.
     */
    private fun lookUp(dns: ByteArray, name: String?): ByteArray? {
        val family = WebCat.ADULT in WebProtection.policy.categories && !(name != null && rules.isExplicitlyAllowed(name))
        if (!family) return forward(dns)
        val reply = https(FAMILY_RESOLVER, dns) ?: return null
        if (name != null && DnsRewrite.isNullRouted(DnsRewrite.parseA(reply))) {
            // The family resolver also stops malware. Asking the malware-only one tells the two apart, so the parent is not misinformed.
            val safeFromMalware = https(MALWARE_RESOLVER, dns)?.let { DnsRewrite.parseA(it) }.orEmpty()
            val category = if (safeFromMalware.isNotEmpty() && !DnsRewrite.isNullRouted(safeFromMalware)) WebCat.ADULT else WebCat.HARMFUL
            Store.log(this, "web protection blocked (${category.name.lowercase()}) by the family resolver: $name")
            WebProtection.blocks.add(Domains.registrable(name) ?: name, category)
        }
        return reply
    }

    /** The ordinary resolver. Where the network blocks it, the same question is asked over HTTPS, so the internet keeps working. */
    private fun forward(dns: ByteArray): ByteArray? {
        if (System.currentTimeMillis() >= plainBlockedUntil) {
            plain(dns)?.let { return it }
            return https(OPEN_RESOLVER, dns)?.also { plainBlockedUntil = System.currentTimeMillis() + 5 * 60_000 }
        }
        return https(OPEN_RESOLVER, dns)
    }

    private fun plain(dns: ByteArray): ByteArray? = try {
        DatagramSocket().use { socket ->
            protect(socket)
            socket.soTimeout = 2000
            socket.send(DatagramPacket(dns, dns.size, InetAddress.getByName(UPSTREAM_DNS), 53))
            val rb = ByteArray(4096)
            val rp = DatagramPacket(rb, rb.size)
            socket.receive(rp)
            rb.copyOf(rp.length)
        }
    } catch (e: Exception) { null }

    /** DNS over HTTPS (RFC 8484). FamilyGuard is outside its own tunnel, so this goes straight out. */
    private fun https(url: String, dns: ByteArray): ByteArray? = try {
        val c = URL(url).openConnection() as HttpsURLConnection
        c.requestMethod = "POST"
        c.connectTimeout = 4000
        c.readTimeout = 4000
        c.doOutput = true
        c.setRequestProperty("Content-Type", "application/dns-message")
        c.setRequestProperty("Accept", "application/dns-message")
        c.outputStream.use { it.write(dns) }
        // Read to the end and closed, not disconnected: the connection is then reused for the next question.
        if (c.responseCode == 200) c.inputStream.use { it.readBytes() } else null
    } catch (e: Exception) { null }

    /**
     * Safe search: a lookup for a search engine is answered with the engine's own safe-search address. Other record types (IPv6, HTTPS)
     * get an empty answer so the browser uses the rewritten IPv4 address. If the safe-search address cannot be found, the normal answer
     * is used, so search never breaks. A browser using its own encrypted DNS skips all of this (see the documented limits).
     */
    private fun safeSearchReply(dns: ByteArray, name: String?): ByteArray? {
        if (name == null || !WebProtection.policy.safeSearch) return null
        val target = SafeSearch.target(name) ?: return null
        val ips = forward(DnsRewrite.buildQuery(target, ((dns[0].toInt() and 0xFF) shl 8) or (dns[1].toInt() and 0xFF)))?.let { DnsRewrite.parseA(it) }.orEmpty()
        if (ips.isEmpty()) return null
        return if (DnsRewrite.queryType(dns) == DnsRewrite.TYPE_A) DnsRewrite.reply(dns, ips) else DnsRewrite.reply(dns, emptyList())
    }

    /** Wrap a DNS payload in IPv4+UDP with source and destination swapped relative to the request. */
    private fun buildResponse(req: ByteArray, ihl: Int, dns: ByteArray): ByteArray {
        val total = 20 + 8 + dns.size
        val b = ByteBuffer.allocate(total)
        b.put(0x45.toByte()); b.put(0); b.putShort(total.toShort())
        b.putShort(0); b.putShort(0x4000.toShort()) // id, DF
        b.put(64); b.put(17); b.putShort(0)
        b.put(req, 16, 4) // src = original dst
        b.put(req, 12, 4) // dst = original src
        b.putShort(53); b.put(req, ihl, 2)  // src port 53, dst port = original src port
        b.putShort((8 + dns.size).toShort()); b.putShort(0) // UDP checksum 0 = not used (valid for IPv4)
        b.put(dns)
        val a = b.array()
        var sum = 0
        for (i in 0 until 20 step 2) sum += ((a[i].toInt() and 0xFF) shl 8) or (a[i + 1].toInt() and 0xFF)
        while (sum shr 16 != 0) sum = (sum and 0xFFFF) + (sum shr 16)
        val ck = sum.inv() and 0xFFFF
        a[10] = (ck shr 8).toByte(); a[11] = ck.toByte()
        return a
    }

    private fun shutdown() {
        running = false
        thread?.interrupt(); thread = null
        runCatching { tun?.close() }; tun = null
    }

    override fun onRevoke() { cutting = false; shutdown(); Store.log(this, "website filter: VPN permission revoked by the user"); super.onRevoke() }
    override fun onDestroy() { shutdown(); super.onDestroy() }

    companion object {
        private const val ACTION_STOP = "com.familyguard.child.STOP_DNS_FILTER"
        private const val VPN_ADDR = "10.77.0.2"
        private const val VPN_ADDR6 = "fd77::2"
        private const val VIRTUAL_DNS = "10.77.0.1"
        private const val UPSTREAM_DNS = "8.8.8.8"
        /** Cloudflare for Families stops adult sites and malware; "security" stops malware only. */
        private const val FAMILY_RESOLVER = "https://family.cloudflare-dns.com/dns-query"
        private const val MALWARE_RESOLVER = "https://security.cloudflare-dns.com/dns-query"
        private const val OPEN_RESOLVER = "https://cloudflare-dns.com/dns-query"
        @Volatile private var plainBlockedUntil = 0L
        @Volatile var running = false
        /** Set while the daily mobile data limit is in force. */
        @Volatile var cutting = false
            private set
        @Volatile private var tunCut = false
        @Volatile var rules: WebsiteRules = WebsiteRules(emptyList())

        fun rulesFromPolicy(policy: org.json.JSONObject?): WebsiteRules {
            val arr = policy?.optJSONArray("websiteRules") ?: return WebsiteRules(emptyList())
            return WebsiteRules((0 until arr.length()).map { val o = arr.getJSONObject(it); o.getString("mode") to o.getString("domain") })
        }

        /** Start or lift the data-limit block. The service then goes back to the website filter, or stops. */
        fun setCut(c: Context, cut: Boolean) {
            cutting = cut
            runCatching { c.startService(Intent(c, DnsFilterService::class.java)) }.onFailure { cutting = !cut } // refused: try again next check
        }

        /** Intent to ask the user for VPN permission, or null if already granted. */
        fun permissionIntent(c: Context): Intent? = prepare(c)

        /** Make the filter match the policy. Verified only when the tunnel is really up (or no rules need it). */
        fun apply(c: Context, policy: org.json.JSONObject?): Result {
            val r = rulesFromPolicy(policy)
            rules = r
            val wp = WebProtectionPolicy.fromPolicy(policy)
            val listsReady = WebProtection.configure(c, wp) // saves the switches, loads the category lists (may fetch), starts or stops the AI check
            if (r.isEmpty && !wp.needsFilter) {
                if (running && !cutting) c.startService(Intent(c, DnsFilterService::class.java).setAction(ACTION_STOP))
                return Result(true, Enforcement.tier(c), "WEBSITE_RULES_CLEARED")
            }
            if (prepare(c) != null) return Result(false, Enforcement.tier(c), "PERMISSION_VPN_MISSING")
            c.startService(Intent(c, DnsFilterService::class.java))
            val deadline = System.currentTimeMillis() + 3000
            while (!running && System.currentTimeMillis() < deadline) Thread.sleep(100)
            // "Enforced" only when the tunnel is really up AND the lists for every switched-on category are really loaded.
            if (!running) return Result(false, Enforcement.tier(c), "WEBSITE_FILTER_NOT_RUNNING")
            if (wp.blocking && !listsReady) return Result(false, Enforcement.tier(c), "WEB_LISTS_UNAVAILABLE")
            return Result(true, Enforcement.tier(c), if (wp.needsFilter) "WEB_PROTECTION_ACTIVE" else "WEBSITE_FILTER_ACTIVE_DNS")
        }
    }
}
