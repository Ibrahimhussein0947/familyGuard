package com.familyguard.poc

import android.content.Context
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** Local persisted state: blocked set (offline enforcement) and command log. */
object Store {
    private fun p(c: Context) = c.getSharedPreferences("poc", Context.MODE_PRIVATE)

    fun blocked(c: Context): Set<String> = p(c).getStringSet("blocked", emptySet()) ?: emptySet()
    fun setBlocked(c: Context, s: Set<String>) = p(c).edit().putStringSet("blocked", s.toSet()).apply()

    fun log(c: Context, line: String) {
        val ts = SimpleDateFormat("HH:mm:ss", Locale.US).format(Date())
        val old = p(c).getString("log", "") ?: ""
        val lines = (listOf("$ts $line") + old.lines().filter { it.isNotBlank() }).take(40)
        p(c).edit().putString("log", lines.joinToString("\n")).commit()
    }

    fun logText(c: Context): String = p(c).getString("log", "") ?: ""
}
