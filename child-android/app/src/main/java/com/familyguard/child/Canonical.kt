package com.familyguard.child

import org.json.JSONArray
import org.json.JSONObject

/**
 * Deterministic JSON that matches the backend's CryptoService.canonical() byte for byte:
 * object keys sorted by UTF-16 code unit, no whitespace, JS JSON.stringify string escaping,
 * integral numbers without a fraction. The server signs these bytes and the device verifies them.
 */
object Canonical {
    fun of(v: Any?): String = when {
        v == null || JSONObject.NULL.equals(v) -> "null"
        v is Boolean -> v.toString()
        v is Int || v is Long -> v.toString()
        v is Double -> num(v)
        v is Float -> num(v.toDouble())
        v is Number -> v.toString()
        v is String -> str(v)
        v is JSONArray -> (0 until v.length()).joinToString(",", "[", "]") { of(v.get(it)) }
        v is JSONObject -> {
            val keys = ArrayList<String>()
            val it = v.keys()
            while (it.hasNext()) keys.add(it.next())
            keys.sorted().joinToString(",", "{", "}") { k -> str(k) + ":" + of(v.get(k)) }
        }
        else -> str(v.toString())
    }

    private fun num(d: Double): String =
        if (d == Math.rint(d) && Math.abs(d) < 1e15) d.toLong().toString() else d.toString()

    /** Same escaping as JavaScript's JSON.stringify for strings. */
    fun str(s: String): String {
        val sb = StringBuilder("\"")
        for (ch in s) {
            when {
                ch == '"' -> sb.append("\\\"")
                ch == '\\' -> sb.append("\\\\")
                ch == '\b' -> sb.append("\\b")
                ch == '\u000C' -> sb.append("\\f")
                ch == '\n' -> sb.append("\\n")
                ch == '\r' -> sb.append("\\r")
                ch == '\t' -> sb.append("\\t")
                ch < ' ' -> sb.append(String.format("\\u%04x", ch.code))
                else -> sb.append(ch)
            }
        }
        return sb.append('"').toString()
    }
}
