package com.familyguard.child

/** Rules that stop an uninstall and reinstall from getting around the parent. Pure, so they are unit-tested. */
object InstallRules {
    /**
     * Is this app waiting for a parent's OK? [baseline] maps each app that was here when the parent turned approval on
     * to its first-install time. An update keeps that time; an uninstall and reinstall changes it. Null = approval off.
     */
    fun held(pkg: String, installedAt: Long, baseline: Map<String, Long>?, approved: Set<String>): Boolean =
        baseline != null && pkg !in approved && baseline[pkg] != installedAt

    /** [carried] is time Android has since forgotten; [seen] is what it reported last time. */
    data class Used(val carried: Long, val seen: Long) {
        val total get() = carried + seen
    }

    /**
     * Android drops an app's usage record when it is uninstalled, which would hand back the whole daily limit.
     * A count that went down on the same day is therefore added to what was already used.
     */
    fun keepUsage(before: Map<String, Used>, now: Map<String, Long>): Map<String, Used> =
        (before.keys + now.keys).associateWith { pkg ->
            val old = before[pkg] ?: Used(0, 0)
            val n = now[pkg] ?: 0L
            // a minute of slack: a tiny dip is rounding, not a wiped record
            if (n + 60_000 < old.seen) Used(old.total, n) else Used(old.carried, maxOf(n, old.seen))
        }
}
