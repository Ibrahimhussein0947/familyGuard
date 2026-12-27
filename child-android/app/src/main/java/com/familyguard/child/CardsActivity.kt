package com.familyguard.child

import android.os.Bundle
import org.json.JSONArray
import org.json.JSONObject

/** "Flashcards": read the question, think, turn the card, and say honestly whether you knew it. */
class CardsActivity : LearnScreen() {
    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        choose()
    }

    private fun choose() {
        page("Flashcards")
        note("Think of the answer before you turn a card. A card you know comes back later; one you do not comes back tomorrow.")
        val codes = listOf("en", "am", "om")
        val spinner = picker(listOf("English", "አማርኛ", "Afaan Oromoo"))
        spinner.setSelection(codes.indexOf(language).coerceAtLeast(0))
        for (subject in listOf("math", "english", "science")) {
            col.addView(Ui.button(this, subjectName(subject), Ui.Kind.QUIET) {
                language = codes[spinner.selectedItemPosition]
                load(subject)
            })
        }
        col.addView(Ui.button(this, "Back", Ui.Kind.QUIET) { finish() })
    }

    private fun load(subject: String) = call("GET", "/device/learn/cards?subject=$subject&language=$language", null) {
        val cards = it.getJSONArray("cards")
        if (cards.length() > 0) front(cards, 0, 0)
        else {
            val next = if (it.isNull("next")) null else it.getString("next")
            end(when {
                it.getInt("total") == 0 -> "There are no cards for this subject yet."
                next != null -> "No cards are due today. The next ones come on $next."
                else -> "That is enough new cards for today. Come back tomorrow."
            })
        }
    }

    private fun front(cards: JSONArray, at: Int, known: Int) {
        val card = cards.getJSONObject(at)
        top(cards, at, card)
        col.addView(Ui.button(this, "Show the answer") { back(cards, at, known) })
        col.addView(Ui.button(this, "Stop", Ui.Kind.QUIET) { choose() })
    }

    private fun back(cards: JSONArray, at: Int, known: Int) {
        val card = cards.getJSONObject(at)
        top(cards, at, card)
        col.addView(Ui.heading(this, card.getString("back")))
        note(card.getString("why"))
        // the next card is shown only once the server has kept this answer
        fun answer(knew: Boolean) = call("POST", "/device/learn/cards/${card.getString("id")}", JSONObject().put("knew", knew)) {
            val total = known + if (knew) 1 else 0
            if (at + 1 < cards.length()) front(cards, at + 1, total)
            else end("Done. You knew $total of ${cards.length()} cards.")
        }
        col.addView(Ui.button(this, "I knew it") { answer(true) })
        col.addView(Ui.button(this, "Not yet", Ui.Kind.QUIET) { answer(false) })
        col.addView(Ui.button(this, "Stop", Ui.Kind.QUIET) { choose() })
    }

    private fun top(cards: JSONArray, at: Int, card: JSONObject) {
        page("Card ${at + 1} of ${cards.length()}")
        note(card.getString("topic"))
        col.addView(Ui.heading(this, card.getString("front")))
    }

    private fun end(message: String) {
        page("Flashcards")
        col.addView(Ui.body(this, message, Ui.NAVY))
        col.addView(Ui.button(this, "Another subject", Ui.Kind.QUIET) { choose() })
        col.addView(Ui.button(this, "Back", Ui.Kind.QUIET) { finish() })
    }
}
