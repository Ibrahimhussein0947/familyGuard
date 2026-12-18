package com.familyguard.child

import org.junit.Assert.*
import org.junit.Test

class FindRulesTest {
    private val now = 10_000_000_000L

    @Test fun percentFromRawBatteryValues() {
        assertEquals(50, FindRules.percent(50, 100))
        assertEquals(4, FindRules.percent(1, 25))
        assertEquals(100, FindRules.percent(300, 100)) // never above 100
    }

    @Test fun unusableBatteryValuesAreUnknownNotZero() {
        assertNull(FindRules.percent(-1, 100))
        assertNull(FindRules.percent(50, 0))
        assertNull(FindRules.percent(50, -1))
    }

    @Test fun finalFixOnlyWhenLowAndNotCharging() {
        assertTrue(FindRules.finalFixDue(5, false, 0, now))
        assertTrue(FindRules.finalFixDue(1, false, 0, now))
        assertFalse(FindRules.finalFixDue(6, false, 0, now))
        assertFalse(FindRules.finalFixDue(3, true, 0, now))
    }

    @Test fun unknownBatteryOrChargingNeverTriggersTheFinalFix() {
        assertFalse(FindRules.finalFixDue(null, false, 0, now))
        assertFalse(FindRules.finalFixDue(3, null, 0, now))
    }

    @Test fun finalFixIsNotRepeatedWithinThirtyMinutes() {
        assertFalse(FindRules.finalFixDue(3, false, now - 29 * 60_000, now))
        assertTrue(FindRules.finalFixDue(3, false, now - 30 * 60_000, now))
        assertTrue(FindRules.finalFixDue(3, false, now + 60_000, now)) // clock went backwards: do not stay silent
    }

    @Test fun lostFixesRunEveryTwoMinutes() {
        assertTrue(FindRules.lostFixDue(0, now))
        assertFalse(FindRules.lostFixDue(now - 119_000, now))
        assertTrue(FindRules.lostFixDue(now - 120_000, now))
        assertTrue(FindRules.lostFixDue(now + 5_000, now))
    }

    @Test fun lostModeEndsAtItsEndTimeOnItsOwn() {
        assertTrue(FindRules.lostActive(now + 1, now))
        assertFalse(FindRules.lostActive(now, now))
        assertFalse(FindRules.lostActive(0, now)) // never set
    }

    @Test fun ringTimeIsClampedWhateverThePayloadSays() {
        assertEquals(30, FindRules.ringSeconds(null))
        assertEquals(5, FindRules.ringSeconds(1))
        assertEquals(60, FindRules.ringSeconds(3600))
        assertEquals(45, FindRules.ringSeconds(45))
        assertEquals(5, FindRules.ringSeconds(-10))
    }

    @Test fun nothingIsSentWhenSharingAndLostModeAreBothOff() {
        assertNull(FindRules.fixReason(false, false, false))
        assertNull(FindRules.fixReason(false, false, true)) // even a nearly empty battery does not override the family's choice
    }

    @Test fun reasonPriorityIsFinalThenLostThenRoutine() {
        assertEquals("LOW_BATTERY", FindRules.fixReason(true, true, true))
        assertEquals("LOW_BATTERY", FindRules.fixReason(false, true, true))
        assertEquals("LOST_MODE", FindRules.fixReason(true, true, false))
        assertEquals("LOST_MODE", FindRules.fixReason(false, true, false)) // lost mode reports even with sharing off
        assertEquals("ROUTINE", FindRules.fixReason(true, false, false))
    }

    @Test fun shutdownFixOnlyWhenSharingOrLostModeIsOn() {
        assertEquals("SHUTDOWN", FindRules.shutdownReason(true, false))
        assertEquals("SHUTDOWN", FindRules.shutdownReason(false, true))
        assertEquals("SHUTDOWN", FindRules.shutdownReason(true, true))
        assertNull(FindRules.shutdownReason(false, false)) // the family's choice is never overridden
    }

    @Test fun aSavedShutdownFixIsSentOnlyWhileItIsStillAcceptable() {
        assertTrue(FindRules.shutdownFixUsable(now - 60_000, now))
        assertTrue(FindRules.shutdownFixUsable(now - 5 * 24 * 3600_000L, now))
        assertFalse(FindRules.shutdownFixUsable(now - 7 * 24 * 3600_000L, now)) // the server only takes 7 days
        assertFalse(FindRules.shutdownFixUsable(now + 1, now)) // a clock in the future is not trusted
    }
}
