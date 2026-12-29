package com.familyguard.child

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class RoomLinkTest {
    @Test fun readsOnlyItsOwnInvitations() {
        assertEquals("AB12CD", RoomLink.code(RoomLink.of("AB12CD")))
        assertNull(RoomLink.code("https://example.com/room/AB12CD"))
        assertNull(RoomLink.code("familyguard://room/AB12CD/extra"))
        assertNull(RoomLink.code(null))
    }
}
