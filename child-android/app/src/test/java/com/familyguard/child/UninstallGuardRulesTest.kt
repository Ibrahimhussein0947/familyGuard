package com.familyguard.child

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class UninstallGuardRulesTest {
    private fun blocks(pkg: String, vararg texts: String) = UninstallGuardRules.removalScreen(pkg, texts.toList())

    @Test fun removalScreensOfThisAppAreClosed() {
        assertTrue(blocks("com.android.settings", "App info", "FamilyGuard", "Open", "Uninstall", "Force stop"))
        assertTrue(blocks("com.google.android.packageinstaller", "FamilyGuard", "Do you want to uninstall this app?"))
        assertTrue(blocks("com.android.settings", "Device admin app", "FamilyGuard", "Deactivate this device admin app"))
        assertTrue(blocks("com.android.settings", "FamilyGuard uninstall guard", "Use FamilyGuard uninstall guard"))
        assertTrue(blocks("com.android.settings", "Stop FamilyGuard uninstall guard?", "Stop", "Cancel"))
        assertTrue(blocks("com.android.vending", "FamilyGuard", "Uninstall", "Open"))
    }

    @Test fun everythingElseIsLeftAlone() {
        assertFalse(blocks("com.android.settings", "App info", "Calculator", "Uninstall", "Force stop"))
        assertFalse(blocks("com.android.settings", "Apps", "Calculator", "FamilyGuard"))
        assertFalse(blocks("com.android.settings", "Accessibility", "FamilyGuard uninstall guard", "Off"))
        assertFalse(blocks("com.android.settings", "Display over other apps", "FamilyGuard", "Allow display over other apps"))
        assertFalse(blocks("com.android.launcher3", "FamilyGuard", "Uninstall"))
        assertFalse(blocks("com.whatsapp", "FamilyGuard", "Uninstall"))
    }

    @Test fun theActiveAdminPageIsClosedEvenWithoutAReadableButton() {
        val texts = listOf("Device admin app", "FamilyGuard", "This admin app is active")
        val page = "com.android.settings.applications.specialaccess.deviceadmin.DeviceAdminAdd"
        assertTrue(UninstallGuardRules.removalScreen("com.android.settings", texts, window = page, adminOn = true))
        assertFalse(UninstallGuardRules.removalScreen("com.android.settings", texts, window = page, adminOn = false))
        assertFalse(UninstallGuardRules.removalScreen("com.android.settings", listOf("Another app"), window = page, adminOn = true))
    }

    @Test fun thePhonesOwnLanguageCounts() {
        assertTrue(UninstallGuardRules.removalScreen("com.android.settings", listOf("FamilyGuard", "Désinstaller"), listOf("Désinstaller")))
    }
}
