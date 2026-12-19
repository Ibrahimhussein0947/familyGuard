package com.familyguard.child

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.util.Base64
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec

class RemovalPinTest {
    private val now = 10_000_000_000L

    private fun policyFor(pin: String, iterations: Int = 2000): JSONObject {
        val salt = ByteArray(16) { (it * 7 + 3).toByte() }
        val hash = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(PBEKeySpec(pin.toCharArray(), salt, iterations, 256)).encoded
        val enc = Base64.getEncoder()
        return JSONObject().put("removalPin", JSONObject().put("salt", enc.encodeToString(salt)).put("hash", enc.encodeToString(hash)).put("iterations", iterations))
    }

    @Test fun rightPasswordPassesAndNearMissesDoNot() {
        val h = RemovalPin.parse(policyFor("482915"))!!
        assertTrue(RemovalPin.verify("482915", h))
        assertFalse(RemovalPin.verify("482916", h))
        assertFalse(RemovalPin.verify("48291", h))
        assertFalse(RemovalPin.verify("", h))
    }

    @Test fun onlySixToEightDigitsAreEvenTried() {
        assertTrue(RemovalPin.wellFormed("123456"))
        assertTrue(RemovalPin.wellFormed("12345678"))
        assertFalse(RemovalPin.wellFormed("12345"))
        assertFalse(RemovalPin.wellFormed("123456789"))
        assertFalse(RemovalPin.wellFormed("12 456"))
        assertFalse(RemovalPin.wellFormed("12345a"))
        val h = RemovalPin.parse(policyFor("482915"))!!
        assertFalse(RemovalPin.verify("482915 ", h)) // trailing space is not the password
    }

    @Test fun noPolicyOrNoFieldMeansNoPassword() {
        assertNull(RemovalPin.parse(null))
        assertNull(RemovalPin.parse(JSONObject()))
        assertNull(RemovalPin.parse(JSONObject("""{"removalPin":null}""")))
    }

    @Test fun malformedFieldsAreTreatedAsNoPasswordNotACrash() {
        assertNull(RemovalPin.parse(JSONObject("""{"removalPin":{"salt":"!!","hash":"!!","iterations":5000}}""")))
        assertNull(RemovalPin.parse(JSONObject("""{"removalPin":{"salt":"AAAA","hash":"AAAA","iterations":10}}"""))) // too few rounds
        assertNull(RemovalPin.parse(JSONObject("""{"removalPin":{"salt":"AAAA","iterations":5000}}""")))
        assertNull(RemovalPin.parse(JSONObject("""{"removalPin":{"salt":"","hash":"","iterations":5000}}""")))
    }

    @Test fun checksAHashMadeByTheBackend() {
        // A fixed vector made with the backend's own code (Node crypto.pbkdf2Sync, SHA-256, 32-byte key) for the password 482915,
        // salt 000102030405060708090a0b0c0d0e0f and 1000 rounds. The phone and the server must agree on this exactly.
        val policy = JSONObject("""{"removalPin":{"salt":"AAECAwQFBgcICQoLDA0ODw==","hash":"RXhJzsL7vvT/crNj2l+IOgOExnzWQsZ/dMqF/DzEioM=","iterations":1000}}""")
        val h = RemovalPin.parse(policy)!!
        assertEquals(32, h.hash.size)
        assertTrue(RemovalPin.verify("482915", h))
        assertFalse(RemovalPin.verify("482916", h))
    }

    @Test fun fiveWrongTriesLockRemovalForFifteenMinutes() {
        var a = RemovalPin.FRESH
        for (i in 1..4) {
            val o = RemovalPin.afterWrong(a, now)
            assertFalse(o.lockedNow)
            a = o.attempts
            assertEquals(i, a.failures)
            assertEquals(0, RemovalPin.lockedFor(a, now))
        }
        assertEquals(1, RemovalPin.triesLeft(a))
        val last = RemovalPin.afterWrong(a, now)
        assertTrue(last.lockedNow)
        assertEquals(now + 15 * 60_000, last.attempts.lockedUntil)
        assertEquals(15 * 60_000L, RemovalPin.lockedFor(last.attempts, now))
        assertEquals(0, last.attempts.failures)
    }

    @Test fun theLockRunsOutAndThenAFreshRunStarts() {
        val locked = RemovalPin.afterWrong(RemovalPin.Attempts(4, 0), now).attempts
        assertTrue(RemovalPin.lockedFor(locked, now + 14 * 60_000) > 0)
        assertEquals(0, RemovalPin.lockedFor(locked, now + 15 * 60_000))
        val next = RemovalPin.afterWrong(locked, now + 16 * 60_000)
        assertFalse(next.lockedNow)
        assertEquals(1, next.attempts.failures)
        assertEquals(0, next.attempts.lockedUntil)
    }

    @Test fun lockTextNeverSaysZeroMinutes() {
        assertEquals("15 minutes", RemovalPin.lockText(15 * 60_000))
        assertEquals("15 minutes", RemovalPin.lockText(14 * 60_000 + 1))
        assertEquals("1 minute", RemovalPin.lockText(60_000))
        assertEquals("less than a minute", RemovalPin.lockText(30_000))
        assertEquals("2 minutes", RemovalPin.lockText(61_000))
    }
}
