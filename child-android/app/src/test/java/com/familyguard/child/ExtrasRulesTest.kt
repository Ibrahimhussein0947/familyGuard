package com.familyguard.child

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ExtrasRulesTest {
    @Test fun fourQuickPressesSignalDangerOnceThenWait() {
        val c = ExtrasRules.PressCounter()
        assertFalse(c.press(0)); assertFalse(c.press(500)); assertFalse(c.press(1000))
        assertTrue(c.press(1500))
        assertFalse(c.press(2000)); assertFalse(c.press(2100)); assertFalse(c.press(2200)); assertFalse(c.press(2300))
    }

    @Test fun slowPressesDoNothing() {
        val c = ExtrasRules.PressCounter()
        for (i in 0..10) assertFalse(c.press(i * 2000L))
    }

    @Test fun theMessageCarriesAMapLinkWhenThereIsAPlace() {
        assertEquals("FamilyGuard SOS: I need help. https://maps.google.com/?q=9.03000,38.74000", ExtrasRules.sosText(9.03, 38.74))
        assertTrue(ExtrasRules.sosText(null, null).contains("not available"))
    }

    @Test fun nothingIsOnUnlessThePolicySaysSo() {
        val p = JSONObject().put("sosSmsPhone", JSONObject.NULL)
        assertNull(ExtrasRules.sosPhone(p))
        assertFalse(ExtrasRules.quizEnabled(p))
        assertNull(ExtrasRules.phoneFreeLine(p))
    }
}
