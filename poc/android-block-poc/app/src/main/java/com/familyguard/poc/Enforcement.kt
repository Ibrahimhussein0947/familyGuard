package com.familyguard.poc

import android.app.AppOpsManager
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.os.Process
import android.provider.Settings

/** Result of applying a command. EXECUTED only if we verified the effect. */
data class Result(val ok: Boolean, val tier: String, val detail: String)

object Enforcement {
    fun admin(c: Context) = ComponentName(c, AdminReceiver::class.java)
    fun dpm(c: Context) = c.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager

    fun isDeviceOwner(c: Context) = dpm(c).isDeviceOwnerApp(c.packageName)

    fun hasUsageAccess(c: Context): Boolean {
        val ops = c.getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
        @Suppress("DEPRECATION")
        val mode = ops.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), c.packageName)
        return mode == AppOpsManager.MODE_ALLOWED
    }

    fun hasOverlay(c: Context) = Settings.canDrawOverlays(c)

    fun block(c: Context, pkg: String): Result {
        if (pkg == c.packageName) return Result(false, "-", "REFUSED_SELF")
        return if (isDeviceOwner(c)) {
            val failed = try {
                dpm(c).setPackagesSuspended(admin(c), arrayOf(pkg), true)
            } catch (e: Exception) {
                return Result(false, "B", "EXCEPTION_" + e.javaClass.simpleName)
            }
            if (failed.isNotEmpty()) return Result(false, "B", "PACKAGE_NOT_SUSPENDABLE_OR_NOT_INSTALLED")
            val verified = dpm(c).isPackageSuspended(admin(c), pkg)
            Result(verified, "B", if (verified) "SUSPENDED_VERIFIED" else "VERIFY_FAILED")
        } else {
            if (!hasUsageAccess(c)) return Result(false, "A", "PERMISSION_USAGE_ACCESS_MISSING")
            if (!hasOverlay(c)) return Result(false, "A", "PERMISSION_OVERLAY_MISSING")
            Store.setBlocked(c, Store.blocked(c) + pkg)
            GuardService.start(c)
            // service start is async; verify via the persisted rule + permissions
            Result(true, "A", "OVERLAY_GUARD_CONFIGURED")
        }
    }

    fun unblock(c: Context, pkg: String): Result {
        Store.setBlocked(c, Store.blocked(c) - pkg)
        if (isDeviceOwner(c)) {
            val failed = try {
                dpm(c).setPackagesSuspended(admin(c), arrayOf(pkg), false)
            } catch (e: Exception) {
                return Result(false, "B", "EXCEPTION_" + e.javaClass.simpleName)
            }
            val verified = failed.isEmpty() && !dpm(c).isPackageSuspended(admin(c), pkg)
            return Result(verified, "B", if (verified) "UNSUSPENDED_VERIFIED" else "VERIFY_FAILED")
        }
        return Result(pkg !in Store.blocked(c), "A", "REMOVED_FROM_GUARD_LIST")
    }
}
