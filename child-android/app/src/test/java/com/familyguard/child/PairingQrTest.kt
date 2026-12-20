package com.familyguard.child

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PairingQrTest {
    @Test fun readsTheParentAppQr() = assertEquals("123456", PairingQr.parse("familyguard://pair?code=123456"))
    @Test fun acceptsABareCode() = assertEquals("654321", PairingQr.parse(" 654321 "))
    @Test fun rejectsOtherSchemesAndShapes() {
        assertNull(PairingQr.parse("https://evil.example/pair?code=123456"))
        assertNull(PairingQr.parse("familyguard://pair?code=12345"))
        assertNull(PairingQr.parse("familyguard://pair?code=1234567"))
        assertNull(PairingQr.parse("familyguard://pair?code=123456&x=1"))
        assertNull(PairingQr.parse("familyguard://other?code=123456"))
        assertNull(PairingQr.parse(""))
        assertNull(PairingQr.parse(null))
    }
}
