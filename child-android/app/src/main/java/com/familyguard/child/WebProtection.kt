package com.familyguard.child

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.URLEncoder

/**
 * Android side of internet protection: keeps the category lists up to date, runs the (opt-in) AI check of unknown domain names
 * in the background, and reports blocks to the parent. The DNS filter calls [categoryOf] and [noteLookup] for every lookup.
 * Everything here works on website names only.
 */
object WebProtection {
    @Volatile var policy: WebProtectionPolicy = WebProtectionPolicy.OFF
    @Volatile private var lists: CategoryLists = CategoryLists.EMPTY
    @Volatile private var listsVersion: String? = null
    private val ai = AiVerdicts()
    private val queue = AiQueue()
    val blocks = BlockCounter()
    @Volatile private var worker: Thread? = null
    @Volatile private var diskLoaded = false

    /** The category to block this host for, or null. Lists first, then what the AI said earlier. Never blocks on the network. */
    fun categoryOf(host: String): WebCat? {
        val p = policy
        if (!p.blocking) return null
        val cats = p.categories
        return lists.categoryOf(host, cats) ?: ai.categoryOf(host, cats)
    }

    /** Called for each lookup: queue a name the phone has never seen for the AI check. A lookup is never held up waiting for the answer. */
    fun noteLookup(host: String) {
        val p = policy
        if (!p.blocking || !p.aiCheck) return
        val d = Domains.registrable(host) ?: return
        if (Domains.category(d) != "other") return // a well-known, ordinary site
        if (ai.known(d) || lists.categoryOf(d, WebCat.values().toSet()) != null) return
        queue.offer(d, System.currentTimeMillis())
    }

    /**
     * Make the phone match the policy: remember the switches, load the lists, start or stop the AI worker.
     * Returns true when the lists for every switched-on category are really loaded, which is what "enforced" means.
     */
    fun configure(c: Context, p: WebProtectionPolicy): Boolean {
        val app = c.applicationContext
        policy = p
        if (!diskLoaded) { loadFromDisk(app); diskLoaded = true }
        val ready = if (p.blocking) ensureLists(app, p) else true
        if (p.blocking && p.aiCheck) startWorker(app) else stopWorker()
        return ready
    }

    private fun listsFile(c: Context) = File(c.filesDir, "web-lists.json")
    private fun aiFile(c: Context) = File(c.filesDir, "web-ai.json")

    private fun loadFromDisk(c: Context) {
        runCatching {
            val f = listsFile(c)
            if (f.exists()) { val o = JSONObject(f.readText()); lists = CategoryLists.parse(o); listsVersion = o.optString("version").ifEmpty { null } }
        }
        runCatching {
            val f = aiFile(c)
            if (f.exists()) { val o = JSONObject(f.readText()); ai.load(o.keys().asSequence().associateWith { o.getString(it) }) }
        }
    }

    /** Ask the server whether the lists changed; keep the saved copy if the server cannot be reached. */
    private fun ensureLists(c: Context, p: WebProtectionPolicy): Boolean {
        try {
            val q = listsVersion?.let { "?version=" + URLEncoder.encode(it, "UTF-8") } ?: ""
            val r = Api.obj(c, "GET", "/device/web-lists$q")
            if (r.optBoolean("changed", true) && r.has("categories")) {
                listsFile(c).writeText(r.toString())
                lists = CategoryLists.parse(r)
                listsVersion = r.optString("version").ifEmpty { null }
                Store.log(c, "web protection: lists updated (${lists.size} domains)")
            }
        } catch (e: Exception) {
            // offline or not allowed on this thread: whatever is saved keeps working
        }
        return p.categories.all { lists.loaded(it) }
    }

    private fun startWorker(c: Context) {
        if (worker?.isAlive == true) return
        worker = Thread({
            try {
                while (!Thread.currentThread().isInterrupted) {
                    Thread.sleep(3000)
                    if (!policy.aiCheck || !policy.blocking) continue
                    val batch = queue.take(System.currentTimeMillis())
                    if (batch.isEmpty()) continue
                    try {
                        val r = Api.obj(c, "POST", "/device/web-classify", JSONObject().put("domains", JSONArray(batch)))
                        val res = r.optJSONObject("results")
                        if (res != null) for (d in batch) if (res.has(d)) ai.put(d, if (res.isNull(d)) null else runCatching { WebCat.valueOf(res.getString(d)) }.getOrNull())
                        saveAi(c)
                    } catch (e: ApiException) {
                        if (e.status == 403) { Store.log(c, "web protection: the AI check is off for this child"); queue.giveBack(emptyList()) }
                        else { queue.giveBack(batch); Thread.sleep(30_000) }
                    } catch (e: InterruptedException) { throw e } catch (e: Exception) { queue.giveBack(batch); Thread.sleep(30_000) }
                }
            } catch (_: InterruptedException) { }
        }, "web-ai").also { it.isDaemon = true; it.start() }
    }

    private fun stopWorker() { worker?.interrupt(); worker = null }

    private fun saveAi(c: Context) { runCatching { aiFile(c).writeText(JSONObject(ai.snapshot()).toString()) } }

    /** Tell the server about blocked attempts (counts per site). A failure keeps the counts for the next pass. */
    fun reportBlocks(c: Context) {
        if (blocks.isEmpty()) return
        val entries: JSONArray = blocks.entries()
        runCatching {
            Api.call(c, "POST", "/device/web-blocked", JSONObject().put("entries", entries))
            blocks.clearReported(entries)
        }
    }

    /** Remove everything (pairing was removed). */
    fun clear(c: Context) {
        stopWorker(); policy = WebProtectionPolicy.OFF; lists = CategoryLists.EMPTY; listsVersion = null; diskLoaded = false
        runCatching { listsFile(c).delete(); aiFile(c).delete() }
    }
}
