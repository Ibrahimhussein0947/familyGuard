package com.familyguard.child

import android.content.Context
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import kotlin.concurrent.thread

/**
 * Push is only a nudge: "you have commands waiting". The device still pulls them from the server and verifies
 * every signature, so a forged or replayed push can at worst cause one extra sync.
 */
object Push {
    /** True when this build was made with the project's google-services.json. */
    fun configured(c: Context): Boolean = runCatching { FirebaseApp.getApps(c).isNotEmpty() }.getOrDefault(false)

    /** Ask Firebase for this device's token and remember it; the next heartbeat tells the server. */
    fun refreshToken(c: Context) {
        if (!configured(c)) return
        runCatching {
            FirebaseMessaging.getInstance().token.addOnSuccessListener { t ->
                if (t != null && t != Store.pushToken(c)) { Store.setPushToken(c, t); thread { Sync.runOnce(c.applicationContext) } }
            }
        }
    }

    fun statusLine(c: Context) = when {
        !configured(c) -> "Instant updates: off (this build has no Firebase config; checking every 15 seconds)"
        Store.pushToken(c) == null -> "Instant updates: starting"
        else -> "Instant updates: on"
    }
}

class ChildMessagingService : FirebaseMessagingService() {
    override fun onNewToken(token: String) {
        Store.setPushToken(this, token)
        if (Store.isPaired(this)) thread { Sync.runOnce(applicationContext) }
    }

    override fun onMessageReceived(message: RemoteMessage) {
        if (!Store.isPaired(this)) return
        // Whatever the payload says, the only thing a push can do is trigger a normal, verified sync.
        if (!GuardService.running) GuardService.startSafely(this)
        thread { Sync.runOnce(applicationContext) }
    }
}
