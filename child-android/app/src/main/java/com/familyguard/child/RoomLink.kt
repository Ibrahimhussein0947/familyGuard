package com.familyguard.child

/** An invitation to a challenge room, as it is written in a QR code or a message. */
object RoomLink {
    private val PATTERN = Regex("familyguard://room/([A-Z0-9]{6})")
    fun of(code: String) = "familyguard://room/$code"
    fun code(text: String?): String? = text?.let { PATTERN.matchEntire(it.trim())?.groupValues?.get(1) }
}
