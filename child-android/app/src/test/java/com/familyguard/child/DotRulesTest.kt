package com.familyguard.child

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DotRulesTest {
    private fun draw(board: DotRules.Board, trail: List<Int>) {
        board.start(trail.first())
        trail.drop(1).forEach { board.drag(it) }
        board.stop()
    }

    @Test fun everyLevelCanBeSolvedWithEverySquareFilled() {
        for (n in 1..60) {
            val level = DotRules.level(n)
            assertTrue(level.solution.all { it.size >= 3 })
            assertEquals(level.size * level.size, level.solution.flatten().toSet().size)
            val board = DotRules.Board(level)
            level.solution.forEach { draw(board, it) }
            assertTrue("level $n", board.solved && board.filled)
        }
    }

    @Test fun drawingOverATrailBreaksItAndAnotherDotBlocks() {
        // two straight trails on a 3 by 3 board: top row and bottom row
        val board = DotRules.Board(DotRules.Level(3, listOf(0 to 2, 6 to 8), emptyList()))
        draw(board, listOf(0, 1, 2))
        assertTrue(board.joined(0))
        board.start(6)
        assertTrue(board.drag(7))
        assertTrue(board.drag(4))
        assertTrue(board.drag(1))
        assertEquals(listOf(0), board.trails[0].toList())
        assertFalse(board.drag(0)) // a dot of the other colour
        assertTrue(board.drag(4)) // back over its own trail
        assertEquals(listOf(6, 7, 4), board.trails[1].toList())
    }
}
