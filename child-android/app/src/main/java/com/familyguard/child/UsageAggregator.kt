package com.familyguard.child

/** One foreground/background transition from UsageStatsManager.queryEvents. */
data class UsageEv(val pkg: String, val resumed: Boolean, val timeMs: Long)

data class AppUsage(val pkg: String, val foregroundMs: Long, val launches: Int)

/**
 * Pure aggregation of ACTIVITY_RESUMED / ACTIVITY_PAUSED events into per-app foreground time and launch counts
 * for the window [startMs, endMs]. Event-based (not queryUsageStats buckets) so day boundaries are exact:
 * an app still open at endMs is counted up to endMs, and one already open at startMs is counted from startMs.
 */
object UsageAggregator {
    fun aggregate(events: List<UsageEv>, startMs: Long, endMs: Long): List<AppUsage> {
        val ms = HashMap<String, Long>()
        val launches = HashMap<String, Int>()
        val openSince = HashMap<String, Long>()

        fun close(pkg: String, at: Long) {
            val since = openSince.remove(pkg) ?: return
            val d = (minOf(at, endMs) - maxOf(since, startMs)).coerceAtLeast(0)
            if (d > 0) ms[pkg] = (ms[pkg] ?: 0L) + d
        }

        val seen = HashSet<String>() // apps that already have any event, so a stray later PAUSED cannot reopen them
        for (e in events.sortedBy { it.timeMs }) {
            if (e.timeMs > endMs) break
            val first = seen.add(e.pkg)
            if (e.resumed) {
                // Only one app is in the foreground: anything still "open" was missing its pause event.
                for (other in openSince.keys.filter { it != e.pkg }) close(other, e.timeMs)
                if (e.pkg !in openSince) {
                    openSince[e.pkg] = e.timeMs
                    if (e.timeMs >= startMs) launches[e.pkg] = (launches[e.pkg] ?: 0) + 1
                }
            } else {
                if (first && e.timeMs >= startMs) {
                    // The app's first event is a pause: it was already open when the window began.
                    // A pause for an app we already closed (late or duplicate event) adds nothing.
                    openSince[e.pkg] = startMs
                }
                close(e.pkg, e.timeMs)
            }
        }
        for (pkg in openSince.keys.toList()) close(pkg, endMs)

        return (ms.keys + launches.keys).toSet()
            .map { AppUsage(it, (ms[it] ?: 0L).coerceAtMost(86_400_000L), launches[it] ?: 0) }
            .filter { it.foregroundMs > 0 }
            .sortedByDescending { it.foregroundMs }
    }
}
