package com.familyguard.child

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ContactsRulesTest {
    @Test fun keepsOnlyNumbersThatCanBeBlocked() {
        assertEquals("+251911223344", ContactsRules.clean(" +251 (91) 122-3344 "))
        assertEquals("0911223344", ContactsRules.clean("0911 22 33 44"))
        assertNull(ContactsRules.clean("911"))
        assertNull(ContactsRules.clean("*804#"))
    }

    @Test fun listsEachPersonOnceWithEachNumberOnce() {
        val people = ContactsRules.people(listOf("sara" to "0922 334455", "Abel" to "+251911223344", "Abel" to "0911223344", "Abel" to "0933445566", "Short" to "994"))
        assertEquals(listOf("Abel", "sara"), people.map { it.name })
        assertEquals(listOf("+251911223344", "0933445566"), people[0].phones)
        assertTrue(ContactsRules.matches(people[0], "ab"))
        assertTrue(ContactsRules.matches(people[1], "3344"))
    }
}
