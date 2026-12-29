package com.familyguard.child

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.random.Random

class ChallengeRulesTest {
    private val games = listOf(ChallengeRules::math, ChallengeRules::series, ChallengeRules::physics, ChallengeRules::element, ChallengeRules::word)

    @Test fun everyQuestionOnEveryLevelOffersFourChoicesWithOneRightAnswer() {
        for (game in games) for (level in 1..ChallengeRules.LEVELS) for (seed in 0..100) {
            val q = game(level, Random(seed))
            assertEquals("${q.big} ${q.options}", 4, q.options.distinct().size)
            assertEquals(1, q.options.count { it == q.answer })
        }
    }

    @Test fun theAlgebraIsRight() {
        for (seed in 0..300) {
            val q = ChallengeRules.math(1 + seed % 6, Random(seed))
            val (a, b, c) = Regex("""(\d+)x \+ (\d+) = (\d+)""").find(q.big)!!.destructured
            assertEquals(c.toInt(), a.toInt() * q.answer.toInt() + b.toInt())
        }
    }

    @Test fun codeHintsCountPlacedAndMisplacedDigits() {
        assertEquals(3 to 0, ChallengeRules.hint("123", "123"))
        assertEquals(1 to 2, ChallengeRules.hint("123", "132"))
        assertEquals(0 to 0, ChallengeRules.hint("123", "456"))
        for (level in 1..ChallengeRules.LEVELS) assertEquals(ChallengeRules.codeLength(level), ChallengeRules.code(level).toSet().size)
    }

    @Test fun aLevelIsPassedOnlyWithFewMistakes() {
        assertTrue(ChallengeRules.passed(2))
        assertTrue(!ChallengeRules.passed(3))
        assertTrue(ChallengeRules.passed(ChallengeRules.codeMistakes(ChallengeRules.codeTries(1), 1)))
    }
}
