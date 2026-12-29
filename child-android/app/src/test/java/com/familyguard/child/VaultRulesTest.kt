package com.familyguard.child

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class VaultRulesTest {
    private fun game() = VaultRules.Game(listOf(listOf(0, 1), listOf(1)), listOf(false, true))

    @Test fun aSwitchFlipsItsLamps() {
        val g = game()
        assertTrue(g.press(0, 0))
        assertEquals(listOf(true, false), g.lit)
        assertTrue(g.press(1, 200))
        assertTrue(g.open)
    }

    @Test fun pressesThatTheServerWouldRefuseDoNotCount() {
        val g = game()
        g.press(0, 0)
        assertFalse(g.press(1, 50))
        g.press(1, 200)
        assertFalse(g.press(0, 400)) // already open
        assertEquals(2, g.moves.size)
    }
}
