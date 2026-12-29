package com.familyguard.child

import android.app.Activity
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.text.InputType
import android.widget.CheckBox
import android.widget.EditText
import android.widget.ScrollView
import android.widget.TextView
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning
import com.google.mlkit.vision.barcode.common.Barcode
import org.json.JSONObject
import kotlin.concurrent.thread

/**
 * Pairing with explicit consent. Whoever holds the phone must read what is monitored and accept before the
 * pairing code is even sent. Nothing is collected or enforced before this succeeds.
 */
class PairActivity : Activity() {
    private lateinit var error: TextView
    private lateinit var pairBtn: android.widget.Button

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        val col = Ui.column(this)
        col.addView(Ui.title(this, "Connect to your parent"))
        col.addView(Ui.body(this, "A parent or guardian set up FamilyGuard for this phone. Please read this before you continue."))

        col.addView(Ui.heading(this, "What is shared with your parent"))
        col.addView(Ui.body(this, CONSENT_SHARED))
        col.addView(Ui.heading(this, "What is never collected"))
        col.addView(Ui.body(this, CONSENT_NOT_COLLECTED))
        col.addView(Ui.heading(this, "What your parent can do"))
        col.addView(Ui.body(this, CONSENT_CAN_DO))
        col.addView(Ui.heading(this, "What you can do"))
        col.addView(Ui.body(this, CONSENT_YOU))

        val agree = CheckBox(this).apply { text = "I have read this and I agree" }
        col.addView(agree)
        val code = EditText(this).apply {
            hint = "6-digit code from your parent"; inputType = InputType.TYPE_CLASS_NUMBER; setSingleLine()
            filters = arrayOf(android.text.InputFilter.LengthFilter(6))
        }
        col.addView(code)
        col.addView(Ui.button(this, "Scan QR code instead") {
            error.text = ""
            val options = GmsBarcodeScannerOptions.Builder().setBarcodeFormats(Barcode.FORMAT_QR_CODE).build()
            GmsBarcodeScanning.getClient(this, options).startScan()
                .addOnSuccessListener { bc ->
                    val c = PairingQr.parse(bc.rawValue)
                    if (c != null) code.setText(c) else error.text = "That QR code is not a FamilyGuard pairing code."
                }
                .addOnCanceledListener { }
                .addOnFailureListener { error.text = "The scanner is not available on this phone. Type the 6-digit code instead." }
        })
        val name = EditText(this).apply { setText(Build.MODEL ?: "My phone"); hint = "Name of this phone"; setSingleLine() }
        col.addView(name)
        error = TextView(this).apply { setTextColor(android.graphics.Color.rgb(176, 0, 32)) }
        col.addView(error)
        pairBtn = Ui.button(this, "Connect") {
            error.text = ""
            when {
                !agree.isChecked -> error.text = "You need to tick the box to continue."
                !Regex("^\\d{6}$").matches(code.text.toString()) -> error.text = "Enter the 6-digit code."
                name.text.isBlank() -> error.text = "Give this phone a name."
                else -> pair(code.text.toString(), name.text.toString().trim().take(80))
            }
        }
        col.addView(pairBtn)
        setContentView(ScrollView(this).apply { addView(col); Ui.applyInsets(this) })
    }

    private fun pair(code: String, deviceName: String) {
        pairBtn.isEnabled = false
        thread {
            try {
                val r = Api.open("POST", "/device/pair", JSONObject()
                    .put("code", code).put("deviceName", deviceName)
                    .put("model", (Build.MODEL ?: "").take(80)).put("osVersion", Build.VERSION.RELEASE)
                    .put("appVersion", BuildConfig.VERSION_NAME)
                    .put("enforcementTier", Enforcement.tier(this))
                    .put("consent", JSONObject().put("accepted", true).put("policyVersion", POLICY_VERSION)))
                Store.savePairing(
                    this, r.getString("deviceId"), r.getString("childId"), r.optString("childName"),
                    r.getString("serverPublicKey"), r.getString("accessToken"), r.getString("refreshToken"),
                )
                Store.log(this, "Paired as ${r.optString("childName")}'s device")
                SyncWorker.schedule(this)
                GuardService.startSafely(this)
                // clears the welcome screen underneath, so the home screen is built fresh
                runOnUiThread { startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TASK or Intent.FLAG_ACTIVITY_NEW_TASK)); finish() }
            } catch (e: ApiException) {
                show(if (e.status == 400) "That code is invalid or has expired. Ask your parent for a new one." else "The server refused the request (${e.status}).")
            } catch (e: Exception) {
                show("Could not reach the server. Check your internet connection and try again.")
            }
        }
    }

    private fun show(msg: String) = runOnUiThread { error.text = msg; pairBtn.isEnabled = true }

    companion object {
        const val POLICY_VERSION = "1.3"
        private const val CONSENT_SHARED =
            "• Which apps are installed on this phone\n• How long and how often you use each app, per day\n• How much mobile data each app uses (the amount only, not what was sent)\n" +
            "• Whether this phone is online, and whether FamilyGuard still has the permissions it needs\n" +
            "• Only while website rules or internet protection are on: the names of websites this phone looks up (for example example.com), counted per day. Never the pages, searches or what you type."
        private const val CONSENT_NOT_COLLECTED =
            "Your text messages, what is said in calls, passwords, what you type, your photos, what is on your screen, the pages you open or your searches. Your contacts and your call list are shared only if you turn that on yourself."
        private const val CONSENT_CAN_DO =
            "• See the same usage numbers you can see in this app\n• Block specific apps (you will see a screen saying the app is blocked)\n" +
            "• Set daily time limits, bedtime, school and study time, and hours when games, social and video apps are allowed (you will see a screen when a rule applies)\n" +
            "• Block websites by domain. This uses a local VPN that only looks at website name lookups (DNS) on this phone; you will be asked to approve it, and Android shows a key icon while it is on.\n" +
            "• Turn on internet protection: block adult, gambling, scam or phishing, and dangerous-content websites, and switch on safe search in Google, Bing, YouTube and DuckDuckGo. You are told which groups are on, and your parent is told when you try to open a blocked site, with its name. If your parent also turns on the AI check, names of websites FamilyGuard does not know yet are sent to your family's server and an AI to be classified. Only the name, never the page.\n" +
            "• See this phone's approximate last-known location — but only if your parent turns location sharing on later (it is off by default), and only after you are asked and separately agree to the location permission on this phone.\n" +
            "• Ask this phone for one photo or a short video (no sound) with the front or back camera — but only if your parent turns the remote camera on later (it is off by default) AND you switch it on yourself in this app. You see every request on your screen, Android shows its camera indicator, you can press Stop, every request is listed in this app, and you can switch it off at any time (your parent is told)."
        private const val CONSENT_YOU =
            "• See everything your parent sees, on the main screen\n• Ask for more time\n" +
            "• Ask FamilyGuard support for a break if no parent can be reached. Support can pause bedtime, school time and limits for up to 2 hours, and your parent is told what you asked and what support decided.\n" +
            "• Ask your parent to allow removing FamilyGuard. It cannot be removed without your parent's OK, and your parent is told if its protection is switched off.\n" +
            "• A notification is always shown while FamilyGuard is active. There is no hidden mode."
    }
}
