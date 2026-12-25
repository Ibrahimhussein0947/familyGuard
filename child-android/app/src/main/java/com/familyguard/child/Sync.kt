package com.familyguard.child

import android.content.Context
import android.os.Build
import androidx.work.WorkManager
import org.json.JSONArray
import org.json.JSONObject

/**
 * One sync pass: heartbeat, fetch and execute commands, reconcile with the signed policy, upload usage.
 * Push (FCM) is not wired yet, so this runs every ~15 s while the guard service is alive and every 15 min via WorkManager.
 */
object Sync {
    private val lock = Any()
    private var lastWebsiteCode: String? = null

    fun runOnce(c: Context): String = synchronized(lock) {
        if (!Store.isPaired(c)) return "not paired"
        val deviceId = Store.deviceId(c)!!
        try {
            val verifier = CommandVerifier(Store.serverKey(c)!!, deviceId)
            RemovalProtection.apply(c) // idempotent: keeps the lock on managed phones even after a reboot or an update
            heartbeat(c)
            processCommands(c, verifier)
            flushShutdownFix(c) // the position saved when the phone was last switched off
            reconcilePolicy(c, verifier)
            syncLostMode(c, verifier)
            uploadUsage(c, force = false)
            Browsing.upload(c)
            runCatching { CallControls.sync(c) }
            WebProtection.reportBlocks(c)
            Store.setLastSync(c, System.currentTimeMillis(), null)
            "ok"
        } catch (e: CredentialsRevoked) {
            handleUnpaired(c)
            "unpaired"
        } catch (e: Exception) {
            val where = e.stackTrace.firstOrNull { it.className.startsWith("com.familyguard") }?.let { " @${it.fileName}:${it.lineNumber}" } ?: ""
            Store.setLastSync(c, Store.lastSync(c), (e.message ?: e.javaClass.simpleName) + where)
            "error: ${e.message}"
        }
    }

    private fun heartbeat(c: Context) {
        val before = System.currentTimeMillis()
        val hb = JSONObject()
            .put("enforcementTier", Enforcement.tier(c))
            .put("appVersion", BuildConfig.VERSION_NAME)
            .put("osVersion", Build.VERSION.RELEASE)
            .put("permissionsOk", Enforcement.permissionsOk(c))
            .put("removalProtection", RemovalProtection.level(c))
            .put("locationPermission", LocationReporter.isReady(c))
        RemoteCamera.heartbeat(c, hb)
        CallControls.heartbeat(c, hb)
        Battery.read(c).let { b -> b.percent?.let { hb.put("batteryPercent", it) }; b.charging?.let { hb.put("batteryCharging", it) } }
        Store.pushToken(c)?.let { hb.put("fcmToken", it) } // lets the server wake this phone instead of waiting for the next poll
        val r = JSONObject(Api.call(c, "POST", "/device/heartbeat", hb))
        val after = System.currentTimeMillis()
        // Midpoint of the round trip approximates when the server stamped its time.
        runCatching { java.time.Instant.parse(r.getString("serverTime")).toEpochMilli() }.onSuccess {
            val skew = it - (before + after) / 2
            if (Math.abs(skew) > 120_000 && Math.abs(skew - Store.clockSkewMs(c)) > 120_000) Store.log(c, "device clock differs from server by ${skew / 1000}s; schedules use server time")
            Store.setClockSkewMs(c, skew)
        }
    }

    /** Tell the server right now how well this phone is protected (used when the admin is switched off). */
    fun reportProtection(c: Context) {
        if (!Store.isPaired(c)) return
        Api.call(c, "POST", "/device/heartbeat", JSONObject().put("removalProtection", RemovalProtection.level(c)))
    }


    /** The child changed the remote-camera switch: tell the server straight away instead of at the next pass. */
    fun reportCamera(c: Context) {
        if (!Store.isPaired(c)) return
        val hb = JSONObject()
        RemoteCamera.heartbeat(c, hb)
        CallControls.heartbeat(c, hb)
        Api.call(c, "POST", "/device/heartbeat", hb)
    }

    /** The child changed the call-sharing switch: tell the server straight away instead of at the next pass. */
    fun reportCalls(c: Context) {
        if (!Store.isPaired(c)) return
        val hb = JSONObject()
        CallControls.heartbeat(c, hb)
        Api.call(c, "POST", "/device/heartbeat", hb)
    }

    /** Acknowledge a command as received. @return false when the server says it is no longer actionable. */
    fun reportReceived(c: Context, id: String): Boolean = report(c, id, "RECEIVED", JSONObject())

    /** Finish a command that completed outside the sync pass (a photo or video). Persisted first, like every other command. */
    fun complete(c: Context, id: String, ok: Boolean, code: String) {
        finish(c, id, if (ok) "EXECUTED" else "FAILED", JSONObject().put("verified", ok).put("tier", Enforcement.tier(c)).put("code", code))
        Store.log(c, "[$id] " + (if (ok) "EXECUTED" else "FAILED") + " $code")
    }

    /** Child asks the family to allow removing the app. Runs on the caller's (background) thread. */
    fun requestRemoval(c: Context, reason: String): String {
        val body = JSONObject()
        if (reason.isNotBlank()) body.put("reason", reason.take(300))
        return JSONObject(Api.call(c, "POST", "/device/removal-requests", body)).optString("note", "Your parent was asked.")
    }

    private fun processCommands(c: Context, v: CommandVerifier) {
        val cmds = Api.arr(c, "/device/commands/pending")
        for (i in 0 until cmds.length()) handle(c, v, cmds.getJSONObject(i))
    }

    private fun handle(c: Context, v: CommandVerifier, cmd: JSONObject) {
        val id = cmd.getString("id")
        val type = cmd.optString("type")

        // A previous run finished this command but its acknowledgement was lost: re-send, never re-execute.
        Store.finished(c, id)?.let {
            report(c, id, it.getString("status"), it.getJSONObject("result"))
            if (type == "WIPE_DATA" && it.getString("status") == "EXECUTED") handleUnpaired(c) // the erase was acknowledged late: finish forgetting the pairing
            return
        }

        val bad = v.check(cmd)
        if (bad != null) {
            Store.log(c, "[$id] REJECTED $type: $bad")
            finish(c, id, "FAILED", JSONObject().put("verified", false).put("code", bad).put("tier", Enforcement.tier(c)))
            return
        }
        if (type == "CAPTURE_PHOTO" || type == "RECORD_VIDEO") { RemoteCamera.onCommand(c, cmd); return } // carried out on screen; finishes on its own
        Store.log(c, "[$id] RECEIVED $type ${cmd.optString("targetPackage")}")
        if (!report(c, id, "RECEIVED", JSONObject())) return // 409: already terminal or expired on the server

        val pkg = if (cmd.isNull("targetPackage")) "" else cmd.optString("targetPackage")
        val r: Result = when (type) {
            "BLOCK_APPLICATION" -> Enforcement.block(c, pkg)
            "UNBLOCK_APPLICATION" -> Enforcement.unblock(c, pkg)
            "REQUEST_USAGE_SYNC" -> { uploadUsage(c, force = true); Result(true, Enforcement.tier(c), "USAGE_SYNCED") }
            "UPDATE_SCREEN_TIME_LIMIT", "UPDATE_BEDTIME" -> {
                val policy = cmd.optJSONObject("payload")?.optJSONObject("policy")
                if (policy == null) Result(false, Enforcement.tier(c), "BAD_PAYLOAD")
                else { Store.setPolicy(c, policy); Enforcement.applyPolicyRules(c) } // verified only if the guard is really running
            }
            "UPDATE_WEBSITE_RULE" -> {
                val policy = cmd.optJSONObject("payload")?.optJSONObject("policy")
                if (policy == null) Result(false, Enforcement.tier(c), "BAD_PAYLOAD")
                else { Store.setPolicy(c, policy); DnsFilterService.apply(c, policy) } // verified only if the DNS filter is really up
            }
            "UPDATE_LOCATION_SHARING" -> {
                // Nothing to enforce here beyond storing the flag: the next sync pass starts or stops reporting
                // fixes on its own, and only once the child has separately granted the location permission.
                val policy = cmd.optJSONObject("payload")?.optJSONObject("policy")
                if (policy == null) Result(false, Enforcement.tier(c), "BAD_PAYLOAD")
                else { Store.setPolicy(c, policy); Result(true, Enforcement.tier(c), if (policy.optBoolean("locationSharingEnabled", false)) "LOCATION_SHARING_ON" else "LOCATION_SHARING_OFF") }
            }
            "UPDATE_TRUSTED_CONTACTS" -> {
                val policy = cmd.optJSONObject("payload")?.optJSONObject("policy")
                if (policy == null) Result(false, Enforcement.tier(c), "BAD_PAYLOAD")
                else {
                    Store.setPolicy(c, policy)
                    // Turning it off needs nothing. Turning it on only counts as enforced once the phone really holds the call-screening role.
                    if (!policy.optBoolean("trustedContactsOnly", false)) Result(true, Enforcement.tier(c), "TRUSTED_CONTACTS_OFF")
                    else if (CallScreening.held(c)) Result(true, Enforcement.tier(c), "TRUSTED_CONTACTS_ON_CALLS")
                    else Result(false, Enforcement.tier(c), if (CallScreening.available()) "NEEDS_CALL_SCREENING_ROLE" else "CALL_SCREENING_UNSUPPORTED")
                }
            }
            "UPDATE_REMOVAL_PIN" -> {
                val policy = cmd.optJSONObject("payload")?.optJSONObject("policy")
                if (policy == null) Result(false, Enforcement.tier(c), "BAD_PAYLOAD")
                else {
                    Store.setPolicy(c, policy)
                    if (RemovalPin.parse(policy) != null) Result(true, Enforcement.tier(c), "REMOVAL_PIN_SET")
                    else Result(true, Enforcement.tier(c), "REMOVAL_PIN_CLEARED")
                }
            }
            "UPDATE_REMOTE_CAMERA" -> {
                val policy = cmd.optJSONObject("payload")?.optJSONObject("policy")
                if (policy == null) Result(false, Enforcement.tier(c), "BAD_PAYLOAD")
                else {
                    Store.setPolicy(c, policy)
                    // Turning it on never starts anything: the child decides in the app. They are told there is a decision waiting.
                    if (RemoteCameraPolicy.enabled(policy)) { RemoteCamera.noticePolicyOn(c); Result(true, Enforcement.tier(c), "REMOTE_CAMERA_ON") }
                    else Result(true, Enforcement.tier(c), "REMOTE_CAMERA_OFF")
                }
            }
            "UPDATE_CALL_CONTROLS" -> {
                val policy = cmd.optJSONObject("payload")?.optJSONObject("policy")
                if (policy == null) Result(false, Enforcement.tier(c), "BAD_PAYLOAD")
                else {
                    Store.setPolicy(c, policy)
                    val cp = CallPolicy.fromPolicy(policy)
                    // Rules that stop calls only count as enforced once the phone really holds the call-screening role. Sharing the log is the child's own decision.
                    if (!cp.needsScreening) Result(true, Enforcement.tier(c), "CALL_CONTROLS_OFF")
                    else if (CallScreening.held(c)) Result(true, Enforcement.tier(c), "CALL_CONTROLS_ON")
                    else Result(false, Enforcement.tier(c), if (CallScreening.available()) "NEEDS_CALL_SCREENING_ROLE" else "CALL_SCREENING_UNSUPPORTED")
                }
            }
            "CALL_ME" -> CallControls.onCallMe(c, cmd.optJSONObject("payload"))
            "LOCATE_NOW" -> locateNow(c)
            "RING_DEVICE" -> {
                val secs = FindRules.ringSeconds(cmd.optJSONObject("payload")?.let { if (it.has("seconds")) it.optInt("seconds") else null })
                // Verified only when the sound really started; the phone shows a notice with a Stop button while it rings.
                if (Ringer.start(c, secs)) Result(true, Enforcement.tier(c), "RINGING") else Result(false, Enforcement.tier(c), "RING_FAILED")
            }
            "ENABLE_LOST_MODE" -> {
                val p = cmd.optJSONObject("payload")
                val until = p?.let { runCatching { java.time.Instant.parse(it.getString("until")).toEpochMilli() }.getOrNull() }
                if (p == null || until == null || !FindRules.lostActive(until, System.currentTimeMillis())) Result(false, Enforcement.tier(c), "BAD_PAYLOAD")
                else {
                    LostMode.enable(c, if (p.isNull("message")) null else p.optString("message").ifBlank { null }, if (p.isNull("contactPhone")) null else p.optString("contactPhone").ifBlank { null }, until)
                    Result(true, Enforcement.tier(c), "LOST_MODE_ON")
                }
            }
            "DISABLE_LOST_MODE" -> { LostMode.disable(c); Result(true, Enforcement.tier(c), "LOST_MODE_OFF") }
            "WIPE_DATA" -> { eraseAndUnpair(c, id); return }
            else -> Result(false, Enforcement.tier(c), "UNSUPPORTED_COMMAND")
        }
        val res = JSONObject().put("verified", r.verified).put("tier", r.tier).put("code", r.code)
        Store.log(c, "[$id] " + (if (r.verified) "EXECUTED" else "FAILED") + " tier=${r.tier} ${r.code}")
        finish(c, id, if (r.verified) "EXECUTED" else "FAILED", res)
    }

    /** Persist the outcome first, then acknowledge, so a network drop between the two cannot cause a second execution. */
    internal fun finish(c: Context, id: String, status: String, result: JSONObject) {
        Store.setFinished(c, id, status, result)
        report(c, id, status, result)
    }

    /** @return false when the server says the command is no longer actionable (409). */
    internal fun report(c: Context, id: String, status: String, result: JSONObject): Boolean = try {
        Api.call(c, "POST", "/device/commands/$id/status", JSONObject().put("status", status).put("result", result))
        true
    } catch (e: ApiException) {
        if (e.status == 409) { Store.log(c, "[$id] server refused $status (already finished/expired)"); false } else throw e
    }

    /** The signed policy is the desired state; make local enforcement match it (covers devices paired after a block was set). */
    private fun reconcilePolicy(c: Context, v: CommandVerifier) {
        val policy = Api.obj(c, "GET", "/device/policy")
        if (!v.policyAuthentic(policy)) { Store.log(c, "policy signature invalid, ignored"); return }
        Store.setPolicy(c, policy)
        Device.syncInstallApproval(c, policy)
        if (policy.optBoolean("approveNewApps", false)) Enforcement.ensureGuard(c)
        ChatNotice.check(c, policy)
        // Keep the DNS filter in line with the signed policy (e.g. after a reboot or a restart of the app).
        val wf = DnsFilterService.apply(c, policy) // idempotent: updates rules, starts or stops the tunnel as needed
        if (wf.code != lastWebsiteCode) { lastWebsiteCode = wf.code; if (!wf.verified) Store.log(c, "policy: website filter -> ${wf.code}") } // log changes only, not every pass
        reportLocation(c, policy)
        val want = HashSet<String>()
        policy.optJSONArray("blockedApps")?.let { for (i in 0 until it.length()) want.add(it.getJSONObject(i).getString("packageName")) }
        for (pkg in want - Store.blocked(c)) {
            val r = Enforcement.block(c, pkg)
            Store.log(c, "policy: block $pkg -> ${r.code}")
        }
        // a managed phone suspends the app itself, and a reinstalled app comes back unsuspended
        if (Enforcement.isDeviceOwner(c)) for (pkg in want) Enforcement.block(c, pkg)
        for (pkg in Store.blocked(c) - want) {
            val r = Enforcement.unblock(c, pkg)
            Store.log(c, "policy: unblock $pkg -> ${r.code}")
        }
    }

    /**
     * One fix per sync pass, only while the family has turned sharing on (the signed policy flag) and the child has
     * granted the permission. A 403 means a guardian switched sharing off in the narrow window since the policy was
     * read; that is not an error, just a race that resolves itself on the next pass.
     */
    private fun reportLocation(c: Context, policy: JSONObject) {
        val now = System.currentTimeMillis()
        LostMode.tick(c, now) // lets an expired lost mode end by itself, even offline
        val sharing = policy.optBoolean("locationSharingEnabled", false)
        val lost = LostMode.active(c, now)
        val battery = Battery.read(c)
        val finalDue = FindRules.finalFixDue(battery.percent, battery.charging, Store.finalFixAt(c), now)
        val reason = FindRules.fixReason(sharing, lost, finalDue) ?: return
        val urgent = reason == "LOW_BATTERY"
        // Lost mode reports every couple of minutes (not every 15 s pass); a nearly empty battery always reports at once.
        if (reason == "LOST_MODE" && !FindRules.lostFixDue(Store.lostFixTried(c), now)) return
        if (reason == "LOST_MODE" || urgent) Store.setLostFixTried(c, now)
        val fix = (if (reason == "ROUTINE") LocationReporter.fetchOne(c) else LocationReporter.fetchFresh(c)) ?: return
        if (postFix(c, fix, battery, reason) && urgent) Store.setFinalFixAt(c, now)
    }

    /** @return false when the server refused (403: sharing was switched off in the narrow window since the policy was read). */
    private fun postFix(c: Context, fix: LocationReporter.Fix, battery: Battery.Reading, reason: String): Boolean {
        val entry = JSONObject().put("latitude", fix.latitude).put("longitude", fix.longitude)
            .put("capturedAt", java.time.Instant.ofEpochMilli(fix.time).toString()).put("reason", reason)
        fix.accuracyM?.let { entry.put("accuracyM", it.toDouble()) }
        battery.percent?.let { entry.put("batteryPercent", it) }
        return try {
            Api.call(c, "POST", "/device/location", JSONObject().put("fixes", JSONArray().put(entry)))
            true
        } catch (e: ApiException) {
            if (e.status != 403) throw e
            false
        }
    }

    /** The child pressed SOS. Runs on the caller's (background) thread. @return a plain sentence for the child. */
    fun sendSos(c: Context, message: String?): String {
        // The location is attached to this one press only, and only if the child has allowed location for this app.
        val fix = if (LocationReporter.hasFineLocation(c)) LocationReporter.fetchFresh(c, 8_000) else null
        val r = Api.obj(c, "POST", "/device/sos", SosRules.body(fix?.latitude, fix?.longitude, fix?.accuracyM, message))
        val sent = r.optBoolean("sent", true)
        return when {
            !sent -> "Your family was already alerted a moment ago."
            fix != null -> "Your family was alerted and sent where you are."
            else -> "Your family was alerted. Your location was not available, so please tell them where you are."
        }
    }

    /** Send the position saved at the last shutdown. Dropped (not retried) when it is too old, unreadable, or the server no longer accepts it. */
    fun flushShutdownFix(c: Context) {
        val saved = Store.pendingShutdown(c) ?: return
        val entry = runCatching { JSONObject(saved) }.getOrNull()
        val at = entry?.let { runCatching { java.time.Instant.parse(it.getString("capturedAt")).toEpochMilli() }.getOrNull() }
        if (entry == null || at == null || !FindRules.shutdownFixUsable(at, System.currentTimeMillis())) { Store.setPendingShutdown(c, null); return }
        try {
            Api.call(c, "POST", "/device/location", JSONObject().put("fixes", JSONArray().put(entry)))
            Store.setPendingShutdown(c, null)
        } catch (e: ApiException) {
            // 403: sharing was switched off since; 400: the server rejects it. Neither will ever succeed, so do not keep it.
            if (e.status == 403 || e.status == 400) Store.setPendingShutdown(c, null) else throw e
        }
    }

    /** "Locate now": a fresh fix, sent right away. Verified only when the server accepted a real fix. */
    private fun locateNow(c: Context): Result {
        val tier = Enforcement.tier(c)
        if (!LocationReporter.hasFineLocation(c)) return Result(false, tier, "NO_LOCATION_PERMISSION")
        val fix = LocationReporter.fetchFresh(c) ?: return Result(false, tier, "NO_FIX")
        return if (postFix(c, fix, Battery.read(c), "LOCATE")) Result(true, tier, "LOCATED") else Result(false, tier, "LOCATION_NOT_ALLOWED")
    }

    /**
     * Restore lost mode from the server's signed state (covers a restart or a missed command). If the phone cannot reach the
     * server, what it already stores stays in force and still ends on its own at the end time.
     */
    private fun syncLostMode(c: Context, v: CommandVerifier) {
        val st = try { Api.obj(c, "GET", "/device/lost-mode") } catch (e: ApiException) { if (e.status == 404) return else throw e }
        if (!v.policyAuthentic(st) || st.optString("deviceId") != Store.deviceId(c)) { Store.log(c, "lost-mode state signature invalid, ignored"); return }
        LostMode.applyServer(c, st)
    }

    /**
     * "Erase FamilyGuard data": lift every restriction, stop the guard, tell the server it is done, then forget the pairing.
     * It removes FamilyGuard's own data only, never the child's photos, messages or accounts. The acknowledgement goes out
     * BEFORE the sign-in is forgotten (it needs it); if it cannot be sent, the next pass repeats it, so the server never
     * believes an erase happened that did not.
     */
    private fun eraseAndUnpair(c: Context, id: String) {
        Ringer.stop(c)
        LostMode.disable(c)
        Browsing.clear(c)
        WebProtection.clear(c); RemoteCamera.clear(c); CallControls.clear(c)
        for (pkg in Store.blocked(c)) Enforcement.unblock(c, pkg)
        GuardService.stop(c)
        DnsFilterService.setCut(c, false)
        DnsFilterService.apply(c, null) // no rules: stops the website filter
        val res = JSONObject().put("verified", true).put("tier", Enforcement.tier(c)).put("code", "FAMILYGUARD_DATA_ERASED")
        Store.log(c, "[$id] EXECUTED erase of FamilyGuard data")
        finish(c, id, "EXECUTED", res)
        handleUnpaired(c)
    }

    /** Only the pictures the server asked for, a few at a time to keep each request small. An older server asks for none. */
    private fun sendIcons(c: Context, missing: JSONArray?, icons: Map<String, String>) {
        if (missing == null) return
        var chunk = JSONArray()
        var size = 0
        fun flush() {
            if (chunk.length() > 0) Api.call(c, "POST", "/device/app-icons", JSONObject().put("icons", chunk))
            chunk = JSONArray(); size = 0
        }
        for (i in 0 until missing.length()) {
            val png = icons[missing.getString(i)] ?: continue
            if (size + png.length > 60_000 || chunk.length() >= 50) flush()
            chunk.put(JSONObject().put("png", png)); size += png.length
        }
        flush()
    }

    fun uploadUsage(c: Context, force: Boolean) {
        if (!Enforcement.hasUsageAccess(c)) return
        val icons = HashMap<String, String>()
        val apps = Device.appsBatch(c, icons)
        val h = apps.toString().hashCode()
        if (apps.length() > 0 && (force || h != Store.appsHash(c))) {
            val r = JSONObject(Api.call(c, "POST", "/device/apps", JSONObject().put("apps", apps)))
            sendIcons(c, r.optJSONArray("missingIcons"), icons) // before the hash is saved, so a failed upload is tried again
            Store.setAppsHash(c, h)
        }
        // Today every pass; the previous six days only every 30 min (or on demand). A day is sent only when it
        // differs from what the server last accepted, so offline stretches are caught up and idle phones are quiet.
        val now = System.currentTimeMillis()
        val backfill = force || now - Store.lastBackfill(c) > 30 * 60_000
        val pending = ArrayList<Pair<String, JSONArray>>()
        for (d in 0..(if (backfill) 6 else 0)) {
            val entries = Device.usageEntries(c, d)
            if (entries.length() == 0) continue
            val date = Device.dateString(Device.dayStart(d))
            if (!force && entries.toString().hashCode() == Store.dayHash(c, date)) continue
            pending.add(date to entries)
        }
        for ((date, entries) in pending) {
            var i = 0
            while (i < entries.length()) { // the server accepts at most 500 entries per request
                val chunk = JSONArray()
                for (j in i until minOf(i + 400, entries.length())) chunk.put(entries.get(j))
                Api.call(c, "POST", "/device/usage", JSONObject().put("entries", chunk))
                i += 400
            }
            Store.setDayHash(c, date, entries.toString().hashCode()) // only after the server accepted it
        }
        // Mobile data per app, on the same days. A problem here (an older server, say) must not stop screen time.
        try {
            for (d in 0..(if (backfill) 6 else 0)) {
                val entries = DataUsage.entries(c, d)
                val key = "data-" + Device.dateString(Device.dayStart(d))
                if (entries.length() == 0 || (!force && entries.toString().hashCode() == Store.dayHash(c, key))) continue
                Api.call(c, "POST", "/device/data-usage", JSONObject().put("entries", entries))
                Store.setDayHash(c, key, entries.toString().hashCode())
            }
        } catch (e: Exception) {
            Store.log(c, "Mobile data amounts not sent: ${e.message}")
        }
        if (backfill) Store.setLastBackfill(c, now)
    }

    /** Child asks for extra time. Runs on the caller's (background) thread. */
    fun requestTime(c: Context, minutes: Int, reason: String) {
        val body = JSONObject().put("requestedMinutes", minutes)
        if (reason.isNotBlank()) body.put("reason", reason.take(300))
        Api.call(c, "POST", "/device/time-requests", body)
    }

    /** Child asks FamilyGuard support for a break, for when no parent can be reached. Runs on the caller's (background) thread. */
    fun requestSupport(c: Context, minutes: Int, reason: String) {
        val body = JSONObject().put("requestedMinutes", minutes).put("audience", "SUPPORT")
        if (reason.isNotBlank()) body.put("reason", reason.take(300))
        Api.call(c, "POST", "/device/time-requests", body)
    }

    /** Tells the family about the removal password. Throws if the server cannot be reached; callers decide whether that matters. */
    fun reportRemovalPin(c: Context, event: String, attempts: Int? = null) {
        val body = JSONObject().put("event", event)
        if (attempts != null) body.put("attempts", attempts)
        Api.call(c, "POST", "/device/removal-pin-events", body)
    }

    /** The guardian removed this device (or its credentials were revoked): lift every restriction and forget the pairing. */
    fun handleUnpaired(c: Context) {
        Store.log(c, "Device was unpaired by a guardian; lifting restrictions")
        Browsing.clear(c)
        WebProtection.clear(c); RemoteCamera.clear(c); CallControls.clear(c)
        Ringer.stop(c)
        LostMode.disable(c)
        for (pkg in Store.blocked(c)) Enforcement.unblock(c, pkg)
        GuardService.stop(c)
        WorkManager.getInstance(c).cancelUniqueWork(SyncWorker.NAME)
        Store.clearPairing(c)
        DataLimit.check(c) // no policy any more: lifts a data-limit block
        RemovalProtection.release(c) // after clearing the pairing so the admin-disabled callback stays silent; now the app can be removed
    }
}
