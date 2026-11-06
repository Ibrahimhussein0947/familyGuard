package com.familyguard.child

import android.app.AppOpsManager
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.os.Process
import android.provider.Settings

/** Outcome of applying a command. `verified` is true only when the effect was checked afterwards. */
data class Result(val verified: Boolean, val tier: String, val code: String)

object Enforcement {
    fun admin(c: Context) = ComponentName(c, AdminReceiver::class.java)
    private fun dpm(c: Context) = c.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager

    fun isDeviceOwner(c: Context) = dpm(c).isDeviceOwnerApp(c.packageName)
    /** Value the backend expects in `enforcementTier`. */
    fun tier(c: Context) = if (isDeviceOwner(c)) "STRONG" else "BASIC"

    fun hasUsageAccess(c: Context): Boolean {
        val ops = c.getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
        @Suppress("DEPRECATION")
        val mode = ops.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), c.packageName)
        return mode == AppOpsManager.MODE_ALLOWED
    }

    fun hasOverlay(c: Context) = Settings.canDrawOverlays(c)

    /** Everything the active tier needs is granted. */
    fun permissionsOk(c: Context) = hasUsageAccess(c) && (isDeviceOwner(c) || hasOverlay(c))

    /** Start the guard service and wait until it is really running (a requested start is not proof). */
    fun ensureGuard(c: Context): Boolean {
        GuardService.start(c)
        val deadline = System.currentTimeMillis() + 3000
        while (!GuardService.running && System.currentTimeMillis() < deadline) Thread.sleep(100)
        return GuardService.running
    }

    /** Limits and schedules are always enforced with the overlay guard, even on a Device Owner phone. */
    fun applyPolicyRules(c: Context): Result {
        if (!hasUsageAccess(c)) return Result(false, "BASIC", "PERMISSION_USAGE_ACCESS_MISSING")
        if (!hasOverlay(c)) return Result(false, "BASIC", "PERMISSION_OVERLAY_MISSING")
        val ok = ensureGuard(c)
        return Result(ok, "BASIC", if (ok) "POLICY_ACTIVE_OVERLAY" else "GUARD_SERVICE_NOT_RUNNING")
    }

    fun block(c: Context, pkg: String): Result {
        if (pkg == c.packageName) return Result(false, tier(c), "REFUSED_SELF")
        return if (isDeviceOwner(c)) {
            val failed = try {
                dpm(c).setPackagesSuspended(admin(c), arrayOf(pkg), true)
            } catch (e: Exception) {
                return Result(false, "STRONG", "EXCEPTION_" + e.javaClass.simpleName)
            }
            if (failed.isNotEmpty()) return Result(false, "STRONG", "PACKAGE_NOT_SUSPENDABLE_OR_NOT_INSTALLED")
            Store.setBlocked(c, Store.blocked(c) + pkg)
            val ok = dpm(c).isPackageSuspended(admin(c), pkg)
            Result(ok, "STRONG", if (ok) "SUSPENDED_VERIFIED" else "VERIFY_FAILED")
        } else {
            if (!hasUsageAccess(c)) return Result(false, "BASIC", "PERMISSION_USAGE_ACCESS_MISSING")
            if (!hasOverlay(c)) return Result(false, "BASIC", "PERMISSION_OVERLAY_MISSING")
            Store.setBlocked(c, Store.blocked(c) + pkg)
            val ok = ensureGuard(c) && pkg in Store.blocked(c)
            Result(ok, "BASIC", if (ok) "OVERLAY_GUARD_ACTIVE" else "GUARD_SERVICE_NOT_RUNNING")
        }
    }

    fun unblock(c: Context, pkg: String): Result {
        if (isDeviceOwner(c)) {
            val failed = try {
                dpm(c).setPackagesSuspended(admin(c), arrayOf(pkg), false)
            } catch (e: Exception) {
                return Result(false, "STRONG", "EXCEPTION_" + e.javaClass.simpleName)
            }
            val ok = failed.isEmpty() && !dpm(c).isPackageSuspended(admin(c), pkg)
            if (ok) Store.setBlocked(c, Store.blocked(c) - pkg)
            return Result(ok, "STRONG", if (ok) "UNSUSPENDED_VERIFIED" else "VERIFY_FAILED")
        }
        Store.setBlocked(c, Store.blocked(c) - pkg)
        return Result(pkg !in Store.blocked(c), "BASIC", "REMOVED_FROM_GUARD_LIST")
    }
}
