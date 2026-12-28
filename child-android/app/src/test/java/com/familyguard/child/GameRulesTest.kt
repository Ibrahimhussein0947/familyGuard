package com.familyguard.child

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.random.Random

class GameRulesTest {
    @Test fun everyPatternOffersItsAnswerOnce() {
        for (seed in 0..300) {
            val p = GameRules.pattern(1 + seed % 6, Random(seed))
            assertEquals(1, p.options.count { it == p.answer })
            assertEquals(p.options.size, p.options.distinct().size)
        }
    }

    @Test fun everyRoadCanBeSolved() {
        for (seed in 0..300) assertTrue(GameRules.road(1 + seed % 8, Random(seed)).solvable())
    }

    @Test fun theRobotStopsAtTheEdgeAndReachesTheFlag() {
        val road = GameRules.Road(4, emptySet())
        assertEquals(listOf(12), road.walk(listOf(GameRules.Move.LEFT, GameRules.Move.UP)))
        val moves = List(3) { GameRules.Move.UP } + List(3) { GameRules.Move.RIGHT }
        assertEquals(road.goal, road.walk(moves).last())
    }

    @Test fun changeAlwaysAddsUpAndIsOffered() {
        for (seed in 0..300) {
            val s = GameRules.sale(1 + seed % 5, Random(seed))
            assertEquals(s.paid, s.price + s.change)
            assertEquals(1, s.options.count { it == s.change })
        }
    }

    @Test fun everyTwinHasExactlyOnePartner() {
        for (level in 1..10) assertTrue(GameRules.deck(level).groupBy { it }.values.all { it.size == 2 })
        assertEquals(listOf(0, 2), listOf(3, 5).map { GameRules.twinMistakes(it, 1) })
    }

    @Test fun everyLevelHasEnoughWordsAndTheyAreMixedUp() {
        for (level in 1..10) {
            val words = GameRules.words(level, GameRules.ROUNDS)
            assertEquals(GameRules.ROUNDS, words.distinctBy { it.text }.size)
            for (w in words) {
                val mixed = GameRules.scramble(w.text)
                assertEquals(w.text.toList().sorted(), mixed.sorted())
                assertTrue(mixed.joinToString("") != w.text)
            }
        }
    }

    @Test fun storiesHaveOneKindChoiceAndBadgesAreEarned() {
        assertTrue(GameRules.STORIES.size >= GameRules.ROUNDS)
        assertTrue(GameRules.STORIES.all { it.kind !in it.others })
        assertTrue(GameRules.badges(0, 0, 0, perfect = false, keptTrying = false).isEmpty())
        assertEquals(6, GameRules.badges(30, 25, 4, perfect = true, keptTrying = true).size)
    }

    @Test fun starsGrowTheGarden() {
        assertEquals(listOf(3, 2, 1), listOf(0, 2, 5).map { GameRules.stars(it) })
        assertEquals(2, GameRules.garden(7).size)
        assertEquals(2, GameRules.starsToNext(7))
    }
}
