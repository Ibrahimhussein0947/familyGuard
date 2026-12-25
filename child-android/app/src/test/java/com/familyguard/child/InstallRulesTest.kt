package com.familyguard.child

import com.familyguard.child.InstallRules.Used
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class InstallRulesTest {
    private val baseline = mapOf("a.app" to 100L)

    @Test fun offHoldsNothing() = assertFalse(InstallRules.held("new.app", 5, null, emptySet()))

    @Test fun newAndReinstalledAppsWaitForTheParent() {
        assertFalse(InstallRules.held("a.app", 100, baseline, emptySet()))
        assertTrue(InstallRules.held("a.app", 900, baseline, emptySet()))
        assertTrue(InstallRules.held("new.app", 900, baseline, emptySet()))
        assertFalse(InstallRules.held("new.app", 900, baseline, setOf("new.app")))
    }

    @Test fun reinstallingDoesNotHandBackUsedTime() {
        var used = InstallRules.keepUsage(emptyMap(), mapOf("a.app" to 600_000L))
        used = InstallRules.keepUsage(used, emptyMap()) // uninstalled: Android forgot it
        assertEquals(600_000L, used.getValue("a.app").total)
        used = InstallRules.keepUsage(used, mapOf("a.app" to 120_000L))
        assertEquals(720_000L, used.getValue("a.app").total)
    }

    @Test fun ordinaryCountingAndSmallDipsAreNotAddedTwice() {
        var used = InstallRules.keepUsage(emptyMap(), mapOf("a.app" to 600_000L))
        used = InstallRules.keepUsage(used, mapOf("a.app" to 590_000L))
        assertEquals(Used(0, 600_000), used.getValue("a.app"))
        used = InstallRules.keepUsage(used, mapOf("a.app" to 700_000L))
        assertEquals(700_000L, used.getValue("a.app").total)
    }
}
