package com.familyguard.child

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test

class ClimbRulesTest {
    private fun day(d: String) = ClimbRules.questions(d, 10).map { it.big + it.options }

    @Test fun friendsGetTheSameQuestionsOnADayAndNewOnesTheNext() {
        assertEquals(day("2026-12-28"), day("2026-12-28"))
        assertNotEquals(day("2026-12-28"), day("2026-12-29"))
    }
}
