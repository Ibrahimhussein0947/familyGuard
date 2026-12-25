package com.familyguard.child

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

class ApiException(val status: Int, val body: String) : IOException("HTTP $status: ${body.take(200)}")

/** Thrown when the server no longer accepts this device's credentials (unpaired by a guardian, or revoked). */
class CredentialsRevoked : IOException("Device credentials were revoked")

/** Minimal blocking JSON client for the device realm. Call from a background thread only. */
object Api {
    private val lock = Any()

    private fun raw(method: String, path: String, body: JSONObject?, bearer: String?): String {
        val conn = URL(BuildConfig.API_BASE + path).openConnection() as HttpURLConnection
        try {
            conn.requestMethod = method
            conn.connectTimeout = 10_000
            // learning answers may come from a small local model, which is slow
            conn.readTimeout = if (path.startsWith("/device/learn")) 200_000 else 20_000
            conn.setRequestProperty("Accept", "application/json")
            if (bearer != null) conn.setRequestProperty("Authorization", "Bearer $bearer")
            if (body != null) {
                conn.doOutput = true
                conn.setRequestProperty("Content-Type", "application/json")
                conn.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            }
            val code = conn.responseCode
            val text = (if (code in 200..299) conn.inputStream else conn.errorStream)?.bufferedReader()?.use { it.readText() } ?: ""
            if (code !in 200..299) throw ApiException(code, text)
            return text
        } finally {
            conn.disconnect()
        }
    }

    /** Multipart upload of one file over HTTPS. Refreshes the access token once on 401, like every other call. */
    fun uploadFile(c: Context, path: String, field: String, fileName: String, bytes: ByteArray, fields: Map<String, String> = emptyMap()): String {
        var access = SecretStore.get(c, "access") ?: refresh(c, null)
        return try { rawUpload(path, field, fileName, bytes, access, fields) }
        catch (e: ApiException) {
            if (e.status != 401) throw e
            access = refresh(c, access)
            rawUpload(path, field, fileName, bytes, access, fields)
        }
    }

    private fun rawUpload(path: String, field: String, fileName: String, bytes: ByteArray, bearer: String, fields: Map<String, String>): String {
        val boundary = "fg" + java.util.UUID.randomUUID().toString().replace("-", "")
        val text = fields.entries.joinToString("") { "--$boundary\r\nContent-Disposition: form-data; name=\"${it.key}\"\r\n\r\n${it.value}\r\n" }
        val head = (text + "--$boundary\r\nContent-Disposition: form-data; name=\"$field\"; filename=\"$fileName\"\r\nContent-Type: application/octet-stream\r\n\r\n").toByteArray(Charsets.UTF_8)
        val tail = ("\r\n--$boundary--\r\n").toByteArray(Charsets.UTF_8)
        val conn = URL(BuildConfig.API_BASE + path).openConnection() as HttpURLConnection
        try {
            conn.requestMethod = "POST"
            conn.connectTimeout = 10_000
            conn.readTimeout = 90_000
            conn.setRequestProperty("Accept", "application/json")
            conn.setRequestProperty("Authorization", "Bearer $bearer")
            conn.setRequestProperty("Content-Type", "multipart/form-data; boundary=$boundary")
            conn.doOutput = true
            conn.setFixedLengthStreamingMode((head.size + bytes.size + tail.size).toLong())
            conn.outputStream.use { it.write(head); it.write(bytes); it.write(tail) }
            val code = conn.responseCode
            val text = (if (code in 200..299) conn.inputStream else conn.errorStream)?.bufferedReader()?.use { it.readText() } ?: ""
            if (code !in 200..299) throw ApiException(code, text)
            return text
        } finally {
            conn.disconnect()
        }
    }

    /** Unauthenticated call (pairing). */
    fun open(method: String, path: String, body: JSONObject?): JSONObject = JSONObject(raw(method, path, body, null))

    /** Authenticated call; transparently refreshes the access token once on 401. */
    fun call(c: Context, method: String, path: String, body: JSONObject? = null): String {
        var access = SecretStore.get(c, "access")
        if (access == null) access = refresh(c, null)
        return try {
            raw(method, path, body, access)
        } catch (e: ApiException) {
            if (e.status != 401) throw e
            raw(method, path, body, refresh(c, access))
        }
    }

    fun obj(c: Context, method: String, path: String, body: JSONObject? = null) = JSONObject(call(c, method, path, body))
    fun arr(c: Context, path: String) = JSONArray(call(c, "GET", path))

    /** Single-flight refresh-token rotation. If another thread already rotated, reuse its result. */
    private fun refresh(c: Context, stale: String?): String = synchronized(lock) {
        val current = SecretStore.get(c, "access")
        if (current != null && current != stale) return current
        val rt = SecretStore.get(c, "refresh") ?: throw CredentialsRevoked()
        try {
            val r = JSONObject(raw("POST", "/device/auth/refresh", JSONObject().put("refreshToken", rt), null))
            SecretStore.put(c, "refresh", r.getString("refreshToken"))
            SecretStore.put(c, "access", r.getString("accessToken"))
            r.getString("accessToken")
        } catch (e: ApiException) {
            if (e.status == 401) throw CredentialsRevoked()
            throw e
        }
    }
}
