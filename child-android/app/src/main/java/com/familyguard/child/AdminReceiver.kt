package com.familyguard.child

import android.app.admin.DeviceAdminReceiver
import android.content.Context
import android.content.Intent
import kotlin.concurrent.thread

/**
 * Device admin / Device Owner component. Device Owner is provisioned with:
 *   adb shell dpm set-device-owner com.familyguard.child/.AdminReceiver
 *
 * While this component is an active admin Android will not uninstall the app, so switching it off is a deliberate step.
 * We say so to the child and tell the guardians immediately when it happens.
 */
class AdminReceiver : DeviceAdminReceiver() {
    /** Shown by Android in the "deactivate" confirmation dialog. */
    override fun onDisableRequested(context: Context, intent: Intent): CharSequence =
        "Your parent will be told right away if you turn this off. To remove FamilyGuard, ask your parent to allow it in the parent app."

    override fun onDisabled(context: Context, intent: Intent) {
        // Tell the family now instead of waiting for the next sync. Nothing to report if the phone was released on purpose.
        if (!Store.isPaired(context)) return
        val pending = goAsync()
        thread {
            try { Sync.reportProtection(context) } catch (_: Exception) { } finally { pending.finish() }
        }
    }
}
