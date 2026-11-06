package com.familyguard.child

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

/**
 * resources/vector.json was produced by the real backend CryptoService (backend/dist), so these tests prove the
 * Android canonicalisation and Ed25519 verification agree with the server byte for byte.
 */
class SigningTest {
    private val vec = JSONObject(javaClass.getResource("/vector.json")!!.readText())
    private val pem = vec.getString("publicKeyPem")
    private val deviceId = "dddddddd-2222-3333-4444-555555555555"
    private val now = Instant.parse("2029-06-01T00:00:00Z").toEpochMilli()

    private fun cmd(name: String = "cmd") = JSONObject(vec.getJSONObject(name).toString())

    @Test fun canonicalMatchesServerBytes() {
        val c = cmd()
        c.remove("signature")
        assertEquals(vec.getString("canonical"), Canonical.of(c))
    }

    @Test fun validCommandsPass() {
        val v = CommandVerifier(pem, deviceId)
        assertNull(v.check(cmd(), now))
        assertNull(v.check(cmd("blockCmd"), now))
    }

    @Test fun tamperedTypeIsRejected() {
        val c = cmd("blockCmd").put("type", "UNBLOCK_APPLICATION")
        assertEquals("BAD_SIGNATURE", CommandVerifier(pem, deviceId).check(c, now))
    }

    @Test fun tamperedTargetIsRejected() {
        val c = cmd("blockCmd").put("targetPackage", "com.android.chrome")
        assertEquals("BAD_SIGNATURE", CommandVerifier(pem, deviceId).check(c, now))
    }

    @Test fun tamperedPayloadIsRejected() {
        val c = cmd()
        c.getJSONObject("payload").getJSONObject("policy").put("extraMinutesToday", 999)
        assertEquals("BAD_SIGNATURE", CommandVerifier(pem, deviceId).check(c, now))
    }

    @Test fun missingSignatureIsRejected() {
        val c = cmd().also { it.remove("signature") }
        assertEquals("BAD_SIGNATURE", CommandVerifier(pem, deviceId).check(c, now))
    }

    @Test fun commandForAnotherDeviceIsRejected() {
        assertEquals("WRONG_DEVICE", CommandVerifier(pem, "00000000-0000-0000-0000-000000000000").check(cmd(), now))
    }

    @Test fun expiredCommandIsRejected() {
        val late = Instant.parse("2031-01-01T00:00:00Z").toEpochMilli()
        assertEquals("COMMAND_EXPIRED", CommandVerifier(pem, deviceId).check(cmd(), late))
    }

    @Test fun signatureFromAnotherKeyIsRejected() {
        // A different (valid-looking) public key must not accept the server's signature.
        val other = "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAGb9ECWmEzf6FQbrBZ9w7lshQhqowtrbLDFw4rXAxZuE=\n-----END PUBLIC KEY-----\n"
        assertEquals("BAD_SIGNATURE", CommandVerifier(other, deviceId).check(cmd(), now))
    }

    @Test fun policySnapshotVerifiesAndDetectsTampering() {
        val v = CommandVerifier(pem, deviceId)
        val p = JSONObject(vec.getJSONObject("policy").toString())
        assertTrue(v.policyAuthentic(p))
        p.getJSONArray("blockedApps").getJSONObject(0).put("packageName", "com.evil.app")
        assertFalse(v.policyAuthentic(p))
    }

    @Test fun realServerKeyFormatParses() {
        // Key exactly as the real backend sent it to the emulator (contains '/', trailing newline).
        val pem = "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAh9sFzou8O01tI1nxxcMimu7/oE0v95xEV2aYDoZgHeE=\n-----END PUBLIC KEY-----\n"
        CommandVerifier(pem, deviceId)
        CommandVerifier(pem.replace("\n", "\r\n"), deviceId)
    }

    @Test fun jsStringEscaping() {
        assertEquals("\"a\\\"b\\\\c\\n\\u0001é/\"", Canonical.str("a\"b\\c\n\u0001é/"))
    }
}
