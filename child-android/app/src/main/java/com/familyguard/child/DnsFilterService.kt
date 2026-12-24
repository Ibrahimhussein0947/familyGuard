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
import java.nio.ByteBuffer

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
                b.setSession("FamilyGuard website filter").addDnsServer(VIRTUAL_DNS).addRoute(VIRTUAL_DNS, 32)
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
        val upstream = DatagramSocket().also { protect(it); it.soTimeout = 4000 }
        try {
            while (!Thread.currentThread().isInterrupted) {
                val n = input.read(buf)
                if (n <= 0) continue
                handlePacket(buf, n, upstream, output)
            }
        } catch (_: Exception) {
        } finally { upstream.close() }
    }

    private fun handlePacket(buf: ByteArray, n: Int, upstream: DatagramSocket, out: FileOutputStream) {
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
        val reply: ByteArray? = when {
            byRule -> { Store.log(this, "website blocked: $name"); Dns.nxdomain(dns) }
            category != null -> {
                Store.log(this, "web protection blocked (${category.name.lowercase()}): $name")
                WebProtection.blocks.add(Domains.registrable(name!!) ?: name, category)
                Dns.nxdomain(dns)
            }
            else -> safeSearchReply(dns, name, upstream) ?: forward(dns, upstream)
        }
        if (reply == null) return
        out.write(buildResponse(buf, ihl, reply))
    }

    private fun forward(dns: ByteArray, upstream: DatagramSocket): ByteArray? = try {
        upstream.send(DatagramPacket(dns, dns.size, InetAddress.getByName(UPSTREAM_DNS), 53))
        val rb = ByteArray(4096)
        val rp = DatagramPacket(rb, rb.size)
        upstream.receive(rp)
        rb.copyOf(rp.length)
    } catch (e: Exception) { null }

    /**
     * Safe search: a lookup for a search engine is answered with the engine's own safe-search address. Other record types (IPv6, HTTPS)
     * get an empty answer so the browser uses the rewritten IPv4 address. If the safe-search address cannot be found, the normal answer
     * is used, so search never breaks. A browser using its own encrypted DNS skips all of this (see the documented limits).
     */
    private fun safeSearchReply(dns: ByteArray, name: String?, upstream: DatagramSocket): ByteArray? {
        if (name == null || !WebProtection.policy.safeSearch) return null
        val target = SafeSearch.target(name) ?: return null
        val ips = forward(DnsRewrite.buildQuery(target, ((dns[0].toInt() and 0xFF) shl 8) or (dns[1].toInt() and 0xFF)), upstream)?.let { DnsRewrite.parseA(it) }.orEmpty()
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
