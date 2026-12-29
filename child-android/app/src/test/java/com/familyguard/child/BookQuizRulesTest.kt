package com.familyguard.child

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class BookQuizRulesTest {
    private fun item(n: Int, subject: String = "physics", difficulty: String = "EASY") =
        BookQuizRules.Item(subject, "Motion", difficulty, "Question $n", listOf("a", "b", "c"), 1, "because")

    @Test fun aSubjectNeedsEnoughQuestionsForALevel() {
        val bank = List(8) { item(it) } + List(7) { item(it, "biology") }
        assertEquals(listOf("physics"), BookQuizRules.subjects(bank))
    }

    @Test fun aSentenceFromABookLosesOneWordAndOffersIt() {
        val words = listOf("gravity", "friction", "velocity", "momentum", "pressure", "density", "current", "voltage")
        val passages = words.map { BookQuizRules.Passage("physics", "Motion", "Grade 11 book", "In this part the pupil will study $it in a simple way.") }
        val clues = BookQuizRules.clues(passages)
        assertEquals(words, clues.map { it.word })
        assertEquals(listOf("physics"), BookQuizRules.clueSubjects(clues))
        val q = BookQuizRules.question(clues[0], clues, 30)
        assertEquals("gravity", q.answer)
        assertTrue("_____" in q.big && "gravity" !in q.big)
        assertEquals(5, q.options.distinct().size)
        assertTrue("gravity" in q.options)
    }

    @Test fun harderLevelsAskHarderQuestionsAndTheAnswerStaysRight() {
        val bank = List(8) { item(it) } + List(8) { item(it + 100, difficulty = "HARD") }
        assertTrue(BookQuizRules.pick(bank, "physics", 1).all { it.difficulty == "EASY" })
        assertTrue(BookQuizRules.pick(bank, "physics", 30).all { it.difficulty == "HARD" })
        val q = BookQuizRules.question(bank[0])
        assertEquals("b", q.answer)
        assertEquals(listOf("a", "b", "c"), q.options.sorted())
    }
}
