package com.familyguard.child

import android.app.Activity
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.InputFilter
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Toast
import kotlin.concurrent.thread

/** Family Chat: messages between this child and their parents only. Checked every 10 seconds while open. */
class ChatActivity : Activity() {
    private lateinit var list: LinearLayout
    private lateinit var scroll: ScrollView
    private val timer = Handler(Looper.getMainLooper())
    private var shown = ""
    private val tick = object : Runnable {
        override fun run() { load(); timer.postDelayed(this, 10_000) }
    }

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        scroll = ScrollView(this).apply { addView(list) }
        val input = EditText(this).apply { hint = "Write a message"; filters = arrayOf(InputFilter.LengthFilter(500)); maxLines = 4 }
        val col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            val pad = Ui.dp(context, 16); setPadding(pad, pad, pad, pad)
            addView(Ui.title(context, "Family Chat"))
            addView(Ui.body(context, "Only you and your parents are here. All your parents can read these messages. They are deleted after 30 days.", Ui.MUTED))
            addView(scroll, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))
            addView(input)
            addView(Ui.button(context, "Send") {
                val text = input.text.toString().trim()
                if (text.isNotEmpty()) thread {
                    try {
                        Api.call(this@ChatActivity, "POST", "/device/chat", org.json.JSONObject().put("body", text))
                        runOnUiThread { input.setText("") }
                        load()
                    } catch (e: Exception) {
                        runOnUiThread { Toast.makeText(this@ChatActivity, "Not sent: ${e.message?.take(80)}", Toast.LENGTH_LONG).show() }
                    }
                }
            })
        }
        // the insets set the padding of the view they are given, so they go on a wrapper and the margins here stay
        setContentView(android.widget.FrameLayout(this).apply { addView(col); Ui.applyInsets(this) })
    }

    override fun onResume() { super.onResume(); timer.post(tick) }
    override fun onPause() { timer.removeCallbacks(tick); super.onPause() }

    private fun load() = thread {
        val raw = runCatching { Api.call(this, "GET", "/device/chat") }.getOrNull() ?: return@thread
        runOnUiThread {
            if (raw == shown) return@runOnUiThread
            shown = raw
            val rows = org.json.JSONArray(raw)
            list.removeAllViews()
            if (rows.length() == 0) list.addView(Ui.body(this, "No messages yet."))
            for (i in 0 until rows.length()) {
                val m = rows.getJSONObject(i)
                list.addView(Ui.body(this, "${if (m.getBoolean("fromChild")) "Me" else m.getString("name")}: ${m.getString("body")}"))
            }
            scroll.post { scroll.fullScroll(ScrollView.FOCUS_DOWN) }
        }
    }
}
