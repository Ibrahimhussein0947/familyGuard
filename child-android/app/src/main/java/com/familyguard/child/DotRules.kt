package com.familyguard.child

import java.util.Random

/**
 * Dot Trails, with no Android in it: join each pair of dots with a trail, and trails never cross. A cell is y * size + x.
 */
object DotRules {
    class Level(val size: Int, val dots: List<Pair<Int, Int>>, val solution: List<List<Int>>)

    fun size(level: Int) = when { level <= 3 -> 5; level <= 8 -> 6; else -> 7 }

    /**
     * The same level number always gives the same board. One trail through every square is shuffled and then cut into
     * pieces, so every board can be solved with all its squares filled.
     */
    fun level(number: Int): Level {
        val size = size(number)
        val random = Random(number * 7919L)
        // start as a snake, row by row
        val trail = ArrayList<Int>()
        for (y in 0 until size) for (x in 0 until size) trail.add(y * size + if (y % 2 == 0) x else size - 1 - x)
        // "backbite": join one end to a neighbour and break the loop that makes, which leaves another trail through every square
        repeat(size * size * 30) {
            if (random.nextBoolean()) trail.reverse()
            val beside = neighbours(trail.last(), size).filter { it != trail[trail.size - 2] }
            val at = trail.indexOf(beside[random.nextInt(beside.size)])
            trail.subList(at + 1, trail.size).reverse()
        }
        val pieces = size
        val lengths = IntArray(pieces) { 3 }
        repeat(size * size - 3 * pieces) { lengths[random.nextInt(pieces)]++ }
        var from = 0
        val solution = lengths.map { n -> trail.subList(from, from + n).toList().also { from += n } }
        return Level(size, solution.map { it.first() to it.last() }, solution)
    }

    fun adjacent(a: Int, b: Int, size: Int) = Math.abs(a % size - b % size) + Math.abs(a / size - b / size) == 1

    private fun neighbours(cell: Int, size: Int) = listOf(cell - size, cell + size, cell - 1, cell + 1)
        .filter { it in 0 until size * size && adjacent(cell, it, size) }

    /** The trails as the child has drawn them so far. */
    class Board(val level: Level) {
        val trails = List(level.dots.size) { ArrayList<Int>() }
        /** The colour being drawn, or -1. */
        var drawing = -1
            private set

        fun dotAt(cell: Int) = level.dots.indexOfFirst { it.first == cell || it.second == cell }

        fun joined(colour: Int): Boolean {
            val t = trails[colour]
            val (a, b) = level.dots[colour]
            return t.size > 1 && ((t.first() == a && t.last() == b) || (t.first() == b && t.last() == a))
        }

        val solved get() = trails.indices.all(::joined)
        val filled get() = trails.sumOf { it.size } == level.size * level.size

        /** A finger goes down: on a dot it starts that colour afresh, on a trail it carries on from there. */
        fun start(cell: Int): Boolean {
            val dot = dotAt(cell)
            drawing = if (dot >= 0) dot else trails.indexOfFirst { cell in it }
            if (drawing < 0) return false
            val t = trails[drawing]
            if (dot >= 0) { t.clear(); t.add(cell) } else cut(t, t.indexOf(cell) + 1)
            return true
        }

        /** The finger moves into [cell]. True if the trails changed. */
        fun drag(cell: Int): Boolean {
            if (drawing < 0) return false
            val t = trails[drawing]
            val own = t.indexOf(cell)
            if (own >= 0) {
                if (own == t.size - 1) return false
                cut(t, own + 1) // going back over your own trail takes it up again
                return true
            }
            if (joined(drawing) || !adjacent(t.last(), cell, level.size)) return false
            val dot = dotAt(cell)
            if (dot >= 0 && dot != drawing) return false
            // drawing over another trail breaks it there
            for (other in trails) if (other !== t && cell in other) cut(other, other.indexOf(cell))
            t.add(cell)
            return true
        }

        fun stop() { drawing = -1 }

        fun clear() { trails.forEach { it.clear() }; drawing = -1 }

        private fun cut(trail: ArrayList<Int>, keep: Int) { trail.subList(keep, trail.size).clear() }
    }
}
