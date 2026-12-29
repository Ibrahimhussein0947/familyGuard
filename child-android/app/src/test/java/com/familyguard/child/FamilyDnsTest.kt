package com.familyguard.child

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class FamilyDnsTest {
    @Test fun recognisesTheAnswerForABlockedName() {
        assertTrue(DnsRewrite.isNullRouted(listOf(byteArrayOf(0, 0, 0, 0))))
        assertFalse(DnsRewrite.isNullRouted(listOf(byteArrayOf(93, 0, 0, 1))))
        assertFalse(DnsRewrite.isNullRouted(emptyList()))
    }
}
