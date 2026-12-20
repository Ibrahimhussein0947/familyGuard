package com.familyguard.child

/** Reads the pairing code out of what the parent app's QR contains. Pure, so it is unit tested. */
object PairingQr {
    /** Accepts `familyguard://pair?code=123456` (what the parent app shows) or a bare 6-digit code. Anything else is rejected. */
    fun parse(raw: String?): String? {
        val s = raw?.trim() ?: return null
        if (Regex("^\\d{6}$").matches(s)) return s
        val m = Regex("^familyguard://pair\\?code=(\\d{6})$").matchEntire(s) ?: return null
        return m.groupValues[1]
    }
}
