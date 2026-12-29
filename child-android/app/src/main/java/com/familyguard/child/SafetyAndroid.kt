package com.familyguard.child

import android.app.role.RoleManager
import android.content.Context
import android.content.Intent
import android.os.Build
import android.telecom.Call
import android.telecom.CallRedirectionService
import android.telecom.CallScreeningService
import android.telecom.PhoneAccountHandle
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.widget.Toast
import android.telephony.PhoneNumberUtils
import androidx.annotation.RequiresApi
import org.json.JSONObject

/** Browsing counts: DNS lookups reduced to a domain and a category on the phone. Fed only while the website filter runs. */
object Browsing {
    val counter = DomainCounter()
    @Volatile private var loaded = false

    fun today(): String = Device.dateString(System.currentTimeMillis())

    /** Called by the DNS filter for every lookup. Only the bare host name is passed in; no URL, path or page content exists at this layer. */
    fun record(host: String) { counter.add(today(), host) }

    private fun ensureLoaded(c: Context) {
        if (loaded) return
        synchronized(this) {
            if (loaded) return
            Store.webCounts(c)?.let { s ->
                runCatching {
                    val o = JSONObject(s)
                    counter.load(o.keys().asSequence().associateWith { d -> o.getJSONObject(d).let { m -> m.keys().asSequence().associateWith { m.getInt(it) } } })
                }
            }
            loaded = true
        }
    }

    /** Upload today's and yesterday's counts if they changed. The server only ever raises a count, so re-sending is safe. */
    fun upload(c: Context) {
        ensureLoaded(c)
        val now = System.currentTimeMillis()
        counter.retain(setOf(Device.dateString(now), Device.dateString(now - 86_400_000L)))
        val snap = counter.snapshot()
        if (snap.isEmpty()) return
        Store.setWebCounts(c, JSONObject(snap.mapValues { JSONObject(it.value) }).toString())
        val entries = counter.entries()
        if (entries.length() == 0) return
        val h = entries.toString().hashCode()
        if (h == Store.webHash(c)) return
        Api.call(c, "POST", "/device/web-usage", JSONObject().put("entries", entries))
        Store.setWebHash(c, h)
    }

    fun clear(c: Context) { counter.retain(emptySet()); Store.setWebCounts(c, null); Store.setWebHash(c, 0) }
}

/** The system "call screening" role: the only way a normal (non-managed) app can stop calls from or to numbers it does not trust. */
@android.annotation.SuppressLint("NewApi") // every use is behind available() (API 29+)
object CallScreening {
    fun available() = Build.VERSION.SDK_INT >= 29
    fun held(c: Context): Boolean = available() && (c.getSystemService(RoleManager::class.java)?.isRoleHeld(RoleManager.ROLE_CALL_SCREENING) == true)
    fun requestIntent(c: Context): Intent? = if (!available()) null else c.getSystemService(RoleManager::class.java)?.createRequestRoleIntent(RoleManager.ROLE_CALL_SCREENING)

    // outgoing calls are a second role: Android ignores what a screening service answers about them
    fun outgoingHeld(c: Context): Boolean = available() && (c.getSystemService(RoleManager::class.java)?.isRoleHeld(RoleManager.ROLE_CALL_REDIRECTION) == true)
    fun outgoingIntent(c: Context): Intent? = if (!available()) null else c.getSystemService(RoleManager::class.java)?.createRequestRoleIntent(RoleManager.ROLE_CALL_REDIRECTION)

    fun seesContacts(c: Context) = c.checkSelfPermission(android.Manifest.permission.READ_CONTACTS) == android.content.pm.PackageManager.PERMISSION_GRANTED
}

/** Stops calls the child places to a blocked number, or to anyone off the list while only approved numbers are allowed. */
@RequiresApi(29)
class OutgoingCallService : CallRedirectionService() {
    override fun onPlaceCall(handle: Uri, initialPhoneAccount: PhoneAccountHandle, allowInteractiveResponse: Boolean) {
        val number = handle.schemeSpecificPart
        val emergency = number != null && runCatching { PhoneNumberUtils.isEmergencyNumber(number) }.getOrDefault(false)
        val verdict = if (!Store.isPaired(this)) CallRules.Verdict.ALLOW else CallRules.decide(CallControls.policy(this), number, emergency, false, System.currentTimeMillis())
        if (verdict == CallRules.Verdict.ALLOW) return placeCallUnmodified()
        cancelCall()
        Handler(Looper.getMainLooper()).post { Toast.makeText(applicationContext, "Your parent does not allow calls to this number", Toast.LENGTH_LONG).show() }
    }
}

/**
 * Trusted-contacts mode, basic enforcement: rejects calls to or from numbers that are not on the family's list while the
 * signed policy says the mode is on. Emergency numbers are always allowed. Texts cannot be controlled this way (only the
 * default messaging app can), and a child can switch the role off in Settings, so the parent app calls this "basic".
 */
@RequiresApi(29)
class TrustedCallScreeningService : CallScreeningService() {
    override fun onScreenCall(details: Call.Details) {
        val number = details.handle?.schemeSpecificPart
        val emergency = number != null && runCatching { PhoneNumberUtils.isEmergencyNumber(number) }.getOrDefault(false)
        val incoming = details.callDirection == Call.Details.DIRECTION_INCOMING
        // An unpaired phone has no rules to apply. Everything else (the young-child list, the blocklist, quiet hours) is decided in CallRules.
        val verdict = if (!Store.isPaired(this)) CallRules.Verdict.ALLOW else CallRules.decide(CallControls.policy(this), number, emergency, incoming, System.currentTimeMillis())
        val r = CallScreeningService.CallResponse.Builder()
        if (verdict != CallRules.Verdict.ALLOW) r.setDisallowCall(true).setRejectCall(true)
        respondToCall(details, r.build())
    }
}
