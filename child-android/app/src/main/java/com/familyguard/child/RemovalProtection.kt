package com.familyguard.child

import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.UserManager

/**
 * Keeps the child from removing FamilyGuard without the family's say-so.
 *
 * What Android allows, honestly:
 *  - LOCKED (managed phone, Device Owner): the system blocks uninstalling the app, force-stopping it and clearing its data,
 *    and safe-mode / factory reset are switched off. This is real protection.
 *  - ADMIN (ordinary phone, Device Admin active): Android refuses to uninstall an active admin app, so the child must first
 *    switch the admin off in Settings. That is a speed bump, not a lock, but the guardians are told the moment it happens.
 *  - NONE: the app can be uninstalled freely.
 *
 * The family's confirmation is the guardian removing the device in the parent app: the phone then calls [release], which
 * lifts every protection (and gives up Device Owner / admin) so the child can uninstall.
 */
object RemovalProtection {
    const val NONE = "NONE"
    const val ADMIN = "ADMIN"
    const val LOCKED = "LOCKED"

    private fun dpm(c: Context) = c.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager

    /** Restrictions that keep the child from getting around the lock; all lifted again by [release]. */
    private val LOCK_RESTRICTIONS = listOf(UserManager.DISALLOW_SAFE_BOOT, UserManager.DISALLOW_FACTORY_RESET)

    fun isAdminActive(c: Context) = dpm(c).isAdminActive(Enforcement.admin(c))

    /** The level that is really in force right now (checked, not assumed). */
    fun level(c: Context): String {
        val d = dpm(c)
        val admin = Enforcement.admin(c)
        return when {
            d.isDeviceOwnerApp(c.packageName) && d.isUninstallBlocked(admin, c.packageName) -> LOCKED
            d.isAdminActive(admin) -> ADMIN
            else -> NONE
        }
    }

    /** Switch on every protection this phone supports. Safe to call repeatedly. @return the level now in force. */
    fun apply(c: Context): String {
        val d = dpm(c)
        val admin = Enforcement.admin(c)
        if (d.isDeviceOwnerApp(c.packageName)) {
            try {
                d.setUninstallBlocked(admin, c.packageName, true)
                // Blocks Force stop and Clear data for this app only (API 30+); other apps stay under the child's control.
                if (Build.VERSION.SDK_INT >= 30) d.setUserControlDisabledPackages(admin, listOf(c.packageName))
                for (r in LOCK_RESTRICTIONS) d.addUserRestriction(admin, r)
            } catch (e: Exception) {
                Store.log(c, "removal protection could not be fully applied: ${e.javaClass.simpleName}")
            }
        }
        return level(c)
    }

    /**
     * A guardian released this phone: lift everything so the app can be uninstalled.
     * Call after the pairing has been cleared so the resulting admin-disabled callback does not raise an alert.
     */
    fun release(c: Context) {
        UninstallGuard.stop()
        val d = dpm(c)
        val admin = Enforcement.admin(c)
        try {
            if (d.isDeviceOwnerApp(c.packageName)) {
                d.setUninstallBlocked(admin, c.packageName, false)
                if (Build.VERSION.SDK_INT >= 30) d.setUserControlDisabledPackages(admin, emptyList())
                for (r in LOCK_RESTRICTIONS) d.clearUserRestriction(admin, r)
                d.clearDeviceOwnerApp(c.packageName) // an active device owner cannot be uninstalled
            } else if (d.isAdminActive(admin)) {
                d.removeActiveAdmin(admin)
            }
        } catch (e: Exception) {
            Store.log(c, "removal protection could not be fully lifted: ${e.javaClass.simpleName}")
        }
    }

    /** Intent that asks the child to turn on Device Admin (ordinary phones). */
    fun adminRequestIntent(c: Context): Intent = Intent(DevicePolicyManager.ACTION_ADD_DEVICE_ADMIN)
        .putExtra(DevicePolicyManager.EXTRA_DEVICE_ADMIN, Enforcement.admin(c))
        .putExtra(DevicePolicyManager.EXTRA_ADD_EXPLANATION, "This stops FamilyGuard being removed by accident. Your parent is told if you turn it off, and can allow removal from the parent app.")

    /** One line for the child's own screen: what protects the app and what that means. */
    fun describe(level: String) = when (level) {
        LOCKED -> "Removal protection: strong. FamilyGuard can only be removed after your parent allows it in the parent app."
        ADMIN -> "Removal protection: on. Turning it off tells your parent. Your parent can allow removal in the parent app."
        else -> "Removal protection: off. FamilyGuard can be removed from this phone, and your parent would be told."
    }
}
