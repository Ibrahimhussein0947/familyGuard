package com.familyguard.child

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.speech.RecognizerIntent
import android.speech.tts.TextToSpeech
import android.widget.Toast
import java.util.Locale

/** The phone's own speech: reading aloud and speech to text. Both depend on what the phone has installed. */
class Voice(private val activity: Activity) {
    private var tts: TextToSpeech? = null
    private var ready = false
    private var waiting: Pair<String, String>? = null

    private fun tag(language: String) = when (language) { "am" -> "am-ET"; "om" -> "om-ET"; else -> "en-US" }

    private var finished: (() -> Unit)? = null

    /** `done` is called on the main thread when the last words have been spoken. It is dropped by `stop`. */
    fun say(text: String, language: String, done: (() -> Unit)? = null) {
        finished = done
        val t = tts ?: TextToSpeech(activity) { status ->
            ready = status == TextToSpeech.SUCCESS
            if (ready) waiting?.let { speak(it.first, it.second) }
            else Toast.makeText(activity, "This phone cannot read aloud.", Toast.LENGTH_LONG).show()
        }.also { tts = it }
        waiting = text to language
        if (ready) speak(text, language) else t.stop()
    }

    private fun speak(text: String, language: String) {
        val t = tts ?: return
        if (t.setLanguage(Locale.forLanguageTag(tag(language))) < TextToSpeech.LANG_AVAILABLE) {
            Toast.makeText(activity, "This phone has no voice for that language.", Toast.LENGTH_LONG).show()
            return
        }
        val parts = text.chunked(3500)
        t.setOnUtteranceProgressListener(object : android.speech.tts.UtteranceProgressListener() {
            override fun onStart(id: String?) {}
            @Deprecated("Deprecated in Java")
            override fun onError(id: String?) {}
            override fun onDone(id: String?) {
                if (id == "fg${parts.lastIndex}") activity.runOnUiThread { finished?.also { finished = null }?.invoke() }
            }
        })
        parts.forEachIndexed { i, part -> t.speak(part, if (i == 0) TextToSpeech.QUEUE_FLUSH else TextToSpeech.QUEUE_ADD, null, "fg$i") }
    }

    fun listen(language: String, requestCode: Int) {
        val ask = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE, tag(language))
        try { activity.startActivityForResult(ask, requestCode) }
        catch (e: ActivityNotFoundException) { Toast.makeText(activity, "This phone cannot listen. Type instead.", Toast.LENGTH_LONG).show() }
    }

    fun heard(data: Intent?) = data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull()

    fun stop() { finished = null; tts?.stop() }
    fun close() { tts?.shutdown(); tts = null }
}
