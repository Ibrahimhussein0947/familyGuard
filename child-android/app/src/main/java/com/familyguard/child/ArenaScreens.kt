package com.familyguard.child

import android.app.AlertDialog
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.text.InputType
import android.view.Gravity
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.Toast
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning
import com.google.zxing.BarcodeFormat
import com.google.zxing.qrcode.QRCodeWriter
import org.json.JSONArray
import org.json.JSONObject
import kotlin.concurrent.thread

/*
 * Friend challenges inside Brain Garden, so the parent's game minutes and rules apply to them as to every other game.
 * The server keeps the score; these screens only show it.
 */

private val GAME_NAMES = mapOf("math" to "🧮 Quick Maths", "pattern" to "🔷 Number Patterns")
private val LEVEL_NAMES = listOf("Easy", "Medium", "Hard")

private fun GamesActivity.list(a: JSONArray) = (0 until a.length()).map(a::getJSONObject)

/** One server call off the main thread; the answer is dropped if the child has moved to another screen. */
private fun GamesActivity.ask(method: String, path: String, body: JSONObject? = null, done: (JSONObject) -> Unit) {
    val from = screen
    thread {
        val result = runCatching { Api.obj(this, method, path, body) }
        runOnUiThread {
            if (screen != from || isFinishing) return@runOnUiThread
            result.fold(done) { e ->
                val said = (e as? ApiException)?.let { runCatching { JSONObject(it.body).getString("message") }.getOrNull() }
                page("🤝 Play with friends")
                col.addView(Ui.body(this, said ?: "Friend games need the internet. Check your connection and try again.", Ui.NAVY))
                col.addView(Ui.button(this, "Back") { friendArena() })
            }
        }
    }
}

internal fun GamesActivity.friendArena() {
    page("🤝 Play with friends")
    col.addView(Ui.body(this, "Loading…", Ui.MUTED))
    ask("GET", "/device/rooms") { data ->
        page("🤝 Play with friends")
        col.addView(label("${data.getString("avatar")}   🪙 ${data.getInt("coins")} coins", 24f, Ui.NAVY), spaced(8))
        col.addView(Ui.button(this, "My pictures", Ui.Kind.QUIET) { pictures() })

        val invites = list(data.getJSONArray("invites"))
        if (invites.isNotEmpty()) col.addView(Ui.heading(this, "Friends waiting for you"))
        for (i in invites) col.addView(Ui.button(this, "Join ${i.getString("from")}: ${GAME_NAMES[i.getString("game")]}") { join(i.getString("code")) })

        col.addView(Ui.heading(this, "Start a game"))
        for ((game, name) in GAME_NAMES) col.addView(Ui.button(this, name) {
            AlertDialog.Builder(this).setTitle(name).setItems(LEVEL_NAMES.toTypedArray()) { _, level ->
                page(name)
                col.addView(Ui.body(this, "Making your room…", Ui.MUTED))
                ask("POST", "/device/rooms", JSONObject().put("game", game).put("level", level + 1)) { showRoom(it) }
            }.show()
        })

        col.addView(Ui.heading(this, "Join a game"))
        col.addView(Ui.button(this, "📷 Scan a friend's QR code", Ui.Kind.QUIET) { scanRoom() })
        col.addView(Ui.button(this, "⌨️ Type a room code", Ui.Kind.QUIET) {
            val input = EditText(this).apply { hint = "6 letters and numbers"; inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS }
            AlertDialog.Builder(this).setTitle("Room code").setView(input).setNegativeButton("Cancel", null)
                .setPositiveButton("Join") { _, _ -> join(input.text.toString().trim()) }.show()
        })

        col.addView(Ui.heading(this, "This week's coins"))
        list(data.getJSONArray("board")).forEachIndexed { i, p ->
            val place = listOf("🥇", "🥈", "🥉").getOrElse(i) { "${i + 1}." }
            col.addView(label("$place  ${p.getString("avatar")} ${p.getString("name")}${if (p.getBoolean("me")) " (you)" else ""}: ${p.getInt("coins")}", 18f, Ui.NAVY))
        }
        if (data.getInt("friends") == 0) col.addView(Ui.body(this, "Add a friend first: share your friend code. A parent on each side says yes.", Ui.MUTED))
        col.addView(Ui.button(this, "My friends", Ui.Kind.QUIET) { summit() })

        val history = list(data.getJSONArray("history"))
        if (history.isNotEmpty()) col.addView(Ui.heading(this, "My last games"))
        for (h in history) col.addView(Ui.body(this, "${h.getString("day")}  ${GAME_NAMES[h.getString("game")]}: place ${h.optInt("place")}, ${h.getInt("points")} points, 🪙 ${h.getInt("coins")}", Ui.NAVY))
        col.addView(Ui.button(this, "Back to the garden", Ui.Kind.QUIET) { home() })
    }
}

internal fun GamesActivity.join(code: String) {
    if (code.length != 6) { Toast.makeText(this, "A room code has 6 letters and numbers.", Toast.LENGTH_LONG).show(); return }
    page("🤝 Play with friends")
    col.addView(Ui.body(this, "Joining…", Ui.MUTED))
    ask("POST", "/device/rooms/join", JSONObject().put("code", code)) { showRoom(it) }
}

private fun GamesActivity.scanRoom() {
    val options = GmsBarcodeScannerOptions.Builder().setBarcodeFormats(Barcode.FORMAT_QR_CODE).build()
    GmsBarcodeScanning.getClient(this, options).startScan()
        .addOnSuccessListener {
            val code = RoomLink.code(it.rawValue)
            if (code != null) join(code) else Toast.makeText(this, "That is not a game invitation.", Toast.LENGTH_LONG).show()
        }
        .addOnFailureListener { Toast.makeText(this, "The scanner is not available. Type the room code instead.", Toast.LENGTH_LONG).show() }
}

private fun GamesActivity.qr(text: String): ImageView {
    val bits = QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, 240, 240)
    val pixels = IntArray(240 * 240) { if (bits.get(it % 240, it / 240)) Color.BLACK else Color.WHITE }
    return ImageView(this).apply { setImageBitmap(Bitmap.createBitmap(pixels, 240, 240, Bitmap.Config.ARGB_8888)); adjustViewBounds = true }
}

/** Waits in the lobby, then plays. [said] is what happened to the last answer. */
private fun GamesActivity.showRoom(room: JSONObject, said: String? = null) {
    val id = room.getString("id")
    val players = list(room.getJSONArray("players"))
    val status = room.getString("status")
    page(GAME_NAMES[room.getString("game")] ?: "Friend game")
    fun again() = later(2500) { ask("GET", "/device/rooms/$id") { showRoom(it, said) } }

    if (status == "LOBBY") {
        val code = room.getString("code")
        col.addView(Ui.body(this, "Your friend scans this, or types the code.", Ui.NAVY))
        col.addView(qr(RoomLink.of(code)), LinearLayout.LayoutParams(Ui.dp(this, 220), WRAP_CONTENT).apply { gravity = Gravity.CENTER_HORIZONTAL; topMargin = Ui.dp(this@showRoom, 12) })
        col.addView(label(code, 34f, Ui.NAVY).apply { gravity = Gravity.CENTER }, spaced(8))
        col.addView(Ui.button(this, "Send the invitation", Ui.Kind.QUIET) {
            val text = "Play with me in FamilyGuard Brain Garden! Room code: $code\n${RoomLink.of(code)}"
            startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text), "Invite a friend"))
        })
        col.addView(Ui.heading(this, "In the room"))
        for (p in players) col.addView(label("${p.getString("avatar")}  ${p.getString("name")}${if (p.getBoolean("me")) " (you)" else ""}", 20f, Ui.NAVY))
        if (!room.getBoolean("host")) col.addView(Ui.body(this, "Waiting for the game to start…", Ui.MUTED))
        else if (players.size > 1) col.addView(Ui.button(this, "Start the game 🚀") { ask("POST", "/device/rooms/$id/start", JSONObject()) { showRoom(it) } })
        else col.addView(Ui.body(this, "Waiting for a friend to join…", Ui.MUTED))
        again()
    } else {
        // the scoreboard, highest first
        for (p in players.sortedByDescending { it.getInt("points") }) {
            val place = if (status == "DONE") listOf("🥇", "🥈", "🥉").getOrElse(p.getInt("place") - 1) { "${p.getInt("place")}." } + " " else ""
            val coins = if (status == "DONE") "   🪙 +${p.getInt("coins")}" else ""
            col.addView(label("$place${p.getString("avatar")} ${p.getString("name")}${if (p.getBoolean("me")) " (you)" else ""}: ${p.getInt("points")}$coins", 18f, Ui.NAVY), spaced(4))
        }
        if (said != null) col.addView(label(said, 17f, Ui.NAVY), spaced(10))
        val q = room.optJSONObject("question")
        if (status == "DONE") {
            col.addView(Ui.body(this, "Well played! Every game makes you quicker.", Ui.MUTED))
        } else if (q != null) {
            col.addView(Ui.body(this, "Question ${q.getInt("index") + 1} of ${q.getInt("of")}  •  ${room.getInt("secondsLeft")} seconds left", Ui.MUTED))
            col.addView(label(q.getString("ask"), 26f, Ui.NAVY), spaced(8))
            val choices = q.getJSONArray("options")
            var tapped = false
            for (i in 0 until choices.length()) col.addView(Ui.button(this, choices.getString(i), Ui.Kind.QUIET) {
                if (tapped) return@button
                tapped = true
                ask("POST", "/device/rooms/$id/answers", JSONObject().put("index", q.getInt("index")).put("choice", i)) {
                    showRoom(it.getJSONObject("room"), if (it.getBoolean("correct")) "✅ Correct!" else "❌ It was ${it.getString("answer")}.")
                }
            }.apply { textSize = 20f })
        } else {
            col.addView(Ui.body(this, "You finished. Waiting for your friends…", Ui.MUTED))
            again()
        }
    }
    col.addView(Ui.button(this, "Leave", Ui.Kind.QUIET) { friendArena() })
}

private fun GamesActivity.pictures(data: JSONObject? = null) {
    if (data == null) {
        page("My pictures")
        col.addView(Ui.body(this, "Loading…", Ui.MUTED))
        ask("GET", "/device/rooms/shop") { pictures(it) }
        return
    }
    page("My pictures")
    col.addView(label("🪙 ${data.getInt("coins")} coins", 22f, Ui.NAVY), spaced(8))
    col.addView(Ui.body(this, "Win coins by playing with friends. They cannot be bought with money.", Ui.MUTED))
    for (a in list(data.getJSONArray("avatars"))) {
        val state = if (a.getBoolean("worn")) "✓ wearing" else if (a.getBoolean("owned")) "wear" else "🪙 ${a.getInt("price")}"
        col.addView(Ui.button(this, "${a.getString("face")}   $state", Ui.Kind.QUIET) {
            fun wear() = ask("POST", "/device/rooms/shop", JSONObject().put("avatar", a.getString("id"))) { pictures(it) }
            if (a.getBoolean("owned")) wear()
            else AlertDialog.Builder(this).setTitle("Get ${a.getString("face")} for ${a.getInt("price")} coins?")
                .setNegativeButton("Not now", null).setPositiveButton("Get it") { _, _ -> wear() }.show()
        }.apply { textSize = 24f })
    }
    col.addView(Ui.button(this, "Back", Ui.Kind.QUIET) { friendArena() })
}
