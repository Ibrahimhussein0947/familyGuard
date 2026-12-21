package com.familyguard.familyguard_parent

import android.app.NotificationChannel
import android.app.NotificationManager
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import android.os.Bundle
import io.flutter.embedding.android.FlutterActivity

class MainActivity : FlutterActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        createAlertChannels()
    }

    /** The server sends every alert to "alerts", except a child's SOS, which goes to "sos" and uses the alarm sound. */
    private fun createAlertChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = getSystemService(NotificationManager::class.java)
        val alerts = NotificationChannel("alerts", getString(R.string.channel_alerts), NotificationManager.IMPORTANCE_HIGH)
        val sos = NotificationChannel("sos", getString(R.string.channel_sos), NotificationManager.IMPORTANCE_HIGH).apply {
            setSound(
                RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM),
                AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build(),
            )
            enableVibration(true)
        }
        manager.createNotificationChannels(listOf(alerts, sos))
    }
}
