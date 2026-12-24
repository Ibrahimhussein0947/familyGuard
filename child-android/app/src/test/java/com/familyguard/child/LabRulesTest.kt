package com.familyguard.child

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class LabRulesTest {
    @Test fun formulas() {
        assertEquals(50, LabRules.distance(10, 5))
        assertEquals(4.0, LabRules.acceleration(20, 5), 0.001)
        assertEquals(0.5, LabRules.current(6, 12), 0.001)
        assertEquals(15.0, LabRules.image(10, 30)!!, 0.001)
        assertNull(LabRules.image(10, 10))
        assertEquals(Triple(6, 0, 3), LabRules.water(6, 6))
        assertEquals(75, LabRules.dominantPercent(1, 1))
        assertEquals(0, LabRules.dominantPercent(0, 0))
        assertEquals(100, LabRules.dominantPercent(2, 0))
    }

    @Test fun everyExperimentRunsAtItsEnds() {
        for (e in LabRules.ALL) {
            e.result(e.inputs.map { it.second.first })
            e.result(e.inputs.map { it.second.last })
            e.result(e.inputs.map { it.third })
        }
        for (c in LabRules.CAREERS) assert(c.interest in LabRules.INTERESTS)
    }
}
