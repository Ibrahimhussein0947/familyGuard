package com.familyguard.child

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class DataLimitRulesTest {
    @Test fun readsTheLimitFromThePolicy() {
        assertEquals(100_000_000L, DataLimitRules.limitBytes(JSONObject("""{"dataLimitMb":100}""")))
        assertNull(DataLimitRules.limitBytes(JSONObject("""{"dataLimitMb":null}""")))
        assertNull(DataLimitRules.limitBytes(JSONObject("{}")))
        assertNull(DataLimitRules.limitBytes(null))
    }

    @Test fun cutsOnlyMobileDataAtTheLimit() {
        assertFalse(DataLimitRules.shouldCut(100, 99, true))
        assertTrue(DataLimitRules.shouldCut(100, 100, true))
        assertFalse(DataLimitRules.shouldCut(100, 500, false))
        assertFalse(DataLimitRules.shouldCut(null, 500, true))
    }
}
