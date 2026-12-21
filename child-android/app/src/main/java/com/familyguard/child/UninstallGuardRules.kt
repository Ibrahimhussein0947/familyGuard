package com.familyguard.child

/**
 * Decides whether a screen is one where FamilyGuard can be removed or switched off. Pure, so it is unit tested.
 * Only system screens are ever looked at, and only for FamilyGuard's own name together with a removal word.
 * The home screen is deliberately not looked at: the removal it starts is caught at the confirmation window.
 */
object UninstallGuardRules {
    const val APP = "FamilyGuard"
    const val GUARD = "FamilyGuard uninstall guard"

    /** English words on those screens. The phone's own language words are added at run time. */
    val ENGLISH_WORDS = listOf("uninstall", "force stop", "clear data", "clear storage", "delete app data", "deactivate")

    fun watched(pkg: String): Boolean = pkg == "com.android.vending" ||
        listOf("settings", "packageinstaller", "permissioncontroller", "securitycenter", "systemmanager").any { pkg.contains(it, ignoreCase = true) }

    /**
     * @param texts every visible text and description on the screen
     * @param localWords removal words in the phone's language
     * @param useGuard the phone's wording of the switch that turns this guard on and off ("Use FamilyGuard uninstall guard")
     * @param window the class of the window on top
     * @param adminOn whether FamilyGuard is an active device admin right now
     */
    fun removalScreen(pkg: String, texts: List<String>, localWords: List<String> = emptyList(), useGuard: String? = null, window: String = "", adminOn: Boolean = false): Boolean {
        if (!watched(pkg) || texts.none { it.contains(APP, ignoreCase = true) }) return false
        // Android's own page for an active admin: its "Deactivate" button cannot be read by other apps, so the page itself counts.
        // Before the admin is on, the same page is the one that switches it on, which must stay open.
        if (adminOn && window.endsWith("DeviceAdminAdd")) return true
        val words = (ENGLISH_WORDS + localWords).filter { it.isNotBlank() }
        // the guard's own name contains "uninstall", so it is taken out before looking for removal words
        if (texts.any { t -> val rest = t.replace(GUARD, "", ignoreCase = true); words.any { rest.contains(it, ignoreCase = true) } }) return true
        // the guard's own settings page or its "turn off?" window; the plain list of services only shows its name
        return texts.any { it.contains(GUARD, ignoreCase = true) } && texts.any { t ->
            t.equals("use $GUARD", ignoreCase = true) || (useGuard != null && t.equals(useGuard, ignoreCase = true)) ||
                t.startsWith("stop ", ignoreCase = true) || t.startsWith("turn off", ignoreCase = true)
        }
    }
}
