package com.familyguard.child

import org.bouncycastle.crypto.params.Ed25519PublicKeyParameters
import org.bouncycastle.crypto.signers.Ed25519Signer
import org.json.JSONObject
import java.time.Instant
import org.bouncycastle.util.encoders.Base64

/**
 * Verifies the Ed25519 signatures the backend puts on commands and on the policy snapshot.
 * A command that fails any check is never executed; the device reports FAILED with the reason code.
 */
class CommandVerifier(publicKeyPem: String, private val deviceId: String) {
    private val key: Ed25519PublicKeyParameters = run {
        // Keep only Base64 characters between the PEM markers; BouncyCastle's decoder behaves the same on every Android version.
        val b64 = publicKeyPem.replace(Regex("-----[^-]*-----"), "").filter { it.isLetterOrDigit() || it == '+' || it == '/' || it == '=' }
        val der = Base64.decode(b64)
        require(der.size == 44) { "unexpected Ed25519 SPKI length ${der.size}" }
        Ed25519PublicKeyParameters(der, 12) // the raw 32-byte key follows a fixed 12-byte SPKI prefix
    }

    private fun verifyBytes(message: String, signatureB64: String): Boolean = try {
        val sig = Base64.decode(signatureB64)
        Ed25519Signer().apply {
            init(false, key)
            val m = message.toByteArray(Charsets.UTF_8)
            update(m, 0, m.size)
        }.verifySignature(sig)
    } catch (e: Exception) { false }

    /** @return null when the command is authentic, addressed to this device and not expired; otherwise a reason code. */
    fun check(cmd: JSONObject, nowMs: Long = System.currentTimeMillis()): String? {
        val signed = JSONObject().apply {
            put("id", cmd.optString("id"))
            put("deviceId", cmd.optString("deviceId"))
            put("childId", cmd.optString("childId"))
            put("type", cmd.optString("type"))
            put("targetPackage", if (cmd.isNull("targetPackage")) JSONObject.NULL else cmd.getString("targetPackage"))
            put("payload", cmd.opt("payload") ?: JSONObject())
            put("expiresAt", cmd.optString("expiresAt"))
        }
        if (!verifyBytes(Canonical.of(signed), cmd.optString("signature"))) return "BAD_SIGNATURE"
        if (cmd.optString("deviceId") != deviceId) return "WRONG_DEVICE"
        val exp = try { Instant.parse(cmd.optString("expiresAt")).toEpochMilli() } catch (e: Exception) { return "BAD_EXPIRY" }
        if (exp <= nowMs) return "COMMAND_EXPIRED"
        return null
    }

    /** The policy snapshot is signed over its body without the `signature` field. */
    fun policyAuthentic(policy: JSONObject): Boolean {
        val sig = policy.optString("signature")
        val body = JSONObject(policy.toString())
        body.remove("signature")
        return verifyBytes(Canonical.of(body), sig)
    }
}
