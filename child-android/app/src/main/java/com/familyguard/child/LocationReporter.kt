package com.familyguard.child

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationManager
import android.os.Build
import androidx.core.content.ContextCompat

/**
 * Reads one location fix per sync pass (last known, not a live GPS request). This piggybacks on the existing poll
 * cadence (~15 s while the guard is running, ~15 min via WorkManager otherwise) instead of running a dedicated
 * location foreground service, so there is no extra persistent indicator beyond the one FamilyGuard already shows,
 * and no continuous GPS drain. Reported honestly in the parent app as "last known", never as live tracking.
 *
 * Location is the most sensitive thing this app can report, so two separate things both have to be true before
 * any fix leaves the phone: the family turned sharing on (a signed policy flag, off by default), and the child
 * granted the Android location permission below. Either one being false means nothing is sent, and the server
 * also refuses fixes while the policy flag is off (see LocationService on the backend).
 */
object LocationReporter {
    data class Fix(val latitude: Double, val longitude: Double, val accuracyM: Float?, val time: Long)

    fun hasFineLocation(c: Context) =
        ContextCompat.checkSelfPermission(c, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED

    /** Before Android 10 there is no separate background permission; foreground access covers it. */
    fun hasBackgroundLocation(c: Context): Boolean = if (Build.VERSION.SDK_INT < 29) hasFineLocation(c)
        else ContextCompat.checkSelfPermission(c, Manifest.permission.ACCESS_BACKGROUND_LOCATION) == PackageManager.PERMISSION_GRANTED

    /** Both grants needed for this to work reliably while the app is not in the foreground. */
    fun isReady(c: Context) = hasFineLocation(c) && hasBackgroundLocation(c)

    /**
     * Of several candidate last-known fixes, the freshest one that is not older than [maxAgeMs], or null if every
     * candidate is stale (or there are none). A negative age (a clock running backwards) is treated as stale, not used.
     * Pure and unit-tested; [fetchOne] is the only part that touches Android APIs.
     */
    fun pickBest(candidates: List<Fix>, now: Long, maxAgeMs: Long): Fix? =
        candidates.filter { now - it.time in 0..maxAgeMs }.maxByOrNull { it.time }

    /**
     * Asks the phone for a new fix right now (used for "Locate now" and lost mode), waiting up to [timeoutMs] in total.
     * Falls back to a recent last-known fix when a live one is not available. Never throws; null means no usable fix.
     */
    fun fetchFresh(c: Context, timeoutMs: Long = 15_000): Fix? {
        if (!hasFineLocation(c)) return null
        val lm = c.getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return fetchOne(c)
        if (Build.VERSION.SDK_INT >= 30) {
            val providers = listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER).filter { runCatching { lm.isProviderEnabled(it) }.getOrDefault(false) }
            for (provider in providers) {
                val latch = java.util.concurrent.CountDownLatch(1)
                var got: Location? = null
                try {
                    lm.getCurrentLocation(provider, null, java.util.concurrent.Executor { r -> r.run() }) { loc -> got = loc; latch.countDown() }
                    latch.await(timeoutMs / providers.size, java.util.concurrent.TimeUnit.MILLISECONDS)
                } catch (e: SecurityException) {
                    return null
                } catch (e: Exception) {
                }
                got?.let { return Fix(it.latitude, it.longitude, if (it.hasAccuracy()) it.accuracy else null, it.time) }
            }
        }
        return fetchOne(c)
    }

    /** Reads last-known locations from every available provider and returns the best one. Never throws. */
    fun fetchOne(c: Context, maxAgeMs: Long = 20 * 60_000): Fix? {
        if (!hasFineLocation(c)) return null
        val lm = c.getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return null
        val candidates = ArrayList<Fix>()
        for (provider in listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER, LocationManager.PASSIVE_PROVIDER)) {
            try {
                if (!lm.isProviderEnabled(provider)) continue
                val loc: Location = lm.getLastKnownLocation(provider) ?: continue
                candidates.add(Fix(loc.latitude, loc.longitude, if (loc.hasAccuracy()) loc.accuracy else null, loc.time))
            } catch (e: SecurityException) {
                // the permission was revoked between the check above and this call; just skip this provider
            } catch (e: Exception) {
            }
        }
        return pickBest(candidates, System.currentTimeMillis(), maxAgeMs)
    }
}
