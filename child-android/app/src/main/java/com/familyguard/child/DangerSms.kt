package com.familyguard.child

import android.Manifest
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.SystemClock
import android.telephony.SmsManager
import androidx.core.content.ContextCompat
import kotlin.concurrent.thread

/**
 * Danger help without internet: four quick power-button presses text this phone's location to the number the parent chose.
 * Nothing appears on the screen, on purpose. It works only after the child has allowed text messages.
 */
object DangerSms {
    fun allowed(c: Context) = ContextCompat.checkSelfPermission(c, Manifest.permission.SEND_SMS) == PackageManager.PERMISSION_GRANTED

    fun send(c: Context) {
        val phone = ExtrasRules.sosPhone(Store.policy(c)) ?: return
        if (!allowed(c)) return
        thread {
            val fix = if (LocationReporter.hasFineLocation(c)) runCatching { LocationReporter.fetchFresh(c, 8_000) }.getOrNull() else null
            runCatching {
                @Suppress("DEPRECATION")
                val sms = if (Build.VERSION.SDK_INT >= 31) c.getSystemService(SmsManager::class.java) else SmsManager.getDefault()
                sms.sendTextMessage(phone, null, ExtrasRules.sosText(fix?.latitude, fix?.longitude), null, null)
                Store.log(c, "Danger text message sent")
            }.onFailure { Store.log(c, "Danger text message failed: ${it.javaClass.simpleName}") }
            runCatching { Sync.sendSos(c, "Sent with the power button") } // the normal alert too, when there is internet
        }
    }

    /** Registered by the guard service: Android delivers screen on/off only to a running app. */
    class Receiver : BroadcastReceiver() {
        private val counter = ExtrasRules.PressCounter()
        override fun onReceive(c: Context, i: Intent) {
            if (counter.press(SystemClock.elapsedRealtime())) send(c.applicationContext)
        }
    }
}
