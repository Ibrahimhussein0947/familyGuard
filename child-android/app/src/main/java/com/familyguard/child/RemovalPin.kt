package com.familyguard.child

import org.json.JSONObject
import java.security.MessageDigest
import java.util.Base64
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec

/**
 * The removal password a guardian set. The phone never holds the password itself, only a salted PBKDF2 hash (from the
 * signed policy), so it can check a typed password offline. Pure logic, no Android classes, so it runs in plain JVM tests.
 *
 * Honest limits:
 *  - It guards the "Remove FamilyGuard" button inside this app, and on a managed (Device Owner) phone it is the only way
 *    the uninstall block is lifted. On an ordinary phone Android lets the child switch device admin off in Settings without
 *    it; the family is alerted instead (see AdminReceiver).
 *  - A 6-digit password has only a million possibilities, so someone who could read the hash off the phone could try them
 *    offline. The slow hash makes that costly, not impossible. Managed phones keep the app's storage out of reach.
 *  - The lock-out clock is the phone's own clock, which a child could change.
 */
object RemovalPin {
    const val MAX_TRIES = 5
    const val LOCK_MS = 15 * 60_000L

    class Hash(val salt: ByteArray, val hash: ByteArray, val iterations: Int)

    /** Attempts so far in this run of wrong tries, and until when removal stays locked (epoch ms, 0 = not locked). */
    data class Attempts(val failures: Int, val lockedUntil: Long)

    /** Result of one try. `lockedNow` is true on the try that used up the last attempt. */
    class Outcome(val attempts: Attempts, val lockedNow: Boolean)

    val FRESH = Attempts(0, 0)

    fun wellFormed(pin: String) = pin.length in 6..8 && pin.all { it in '0'..'9' }

    /** The hash from the policy snapshot, or null if no removal password is set (or the field is malformed). */
    fun parse(policy: JSONObject?): Hash? {
        val o = policy?.optJSONObject("removalPin") ?: return null
        val iterations = o.optInt("iterations", 0)
        if (iterations < 1000) return null
        return try {
            val salt = Base64.getDecoder().decode(o.getString("salt"))
            val hash = Base64.getDecoder().decode(o.getString("hash"))
            if (salt.isEmpty() || hash.isEmpty()) null else Hash(salt, hash, iterations)
        } catch (_: Exception) { null }
    }

    /** Slow on purpose: call from a background thread. */
    fun verify(pin: String, h: Hash): Boolean {
        if (!wellFormed(pin)) return false
        val key = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
            .generateSecret(PBEKeySpec(pin.toCharArray(), h.salt, h.iterations, h.hash.size * 8)).encoded
        return MessageDigest.isEqual(key, h.hash)
    }

    /** Milliseconds of lock-out left (0 if a try is allowed now). A lock that has run out is forgotten by [afterWrong]. */
    fun lockedFor(a: Attempts, now: Long): Long = if (a.lockedUntil > now) a.lockedUntil - now else 0

    fun afterWrong(a: Attempts, now: Long): Outcome {
        val base = if (a.lockedUntil in 1..now) FRESH else a // an old lock has expired: start a new run
        val failures = base.failures + 1
        return if (failures >= MAX_TRIES) Outcome(Attempts(0, now + LOCK_MS), true) else Outcome(Attempts(failures, 0), false)
    }

    fun triesLeft(a: Attempts) = (MAX_TRIES - a.failures).coerceAtLeast(0)

    /** "14 minutes" / "1 minute" / "less than a minute": never shows 0 minutes while a lock remains. */
    fun lockText(ms: Long): String {
        val min = ((ms + 59_999) / 60_000).toInt().coerceAtLeast(1)
        return if (ms < 60_000) "less than a minute" else if (min == 1) "1 minute" else "$min minutes"
    }
}
