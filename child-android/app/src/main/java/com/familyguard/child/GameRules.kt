package com.familyguard.child

import kotlin.random.Random

/** The rules of the Brain Garden games, with no Android in them so they can be tested. */
object GameRules {
    const val DAILY_MINUTES = 15 // when the parent has not chosen
    const val ROUNDS = 5

    // ----- Shape Detective: what comes next? -----

    class Pattern(val shown: List<String>, val options: List<String>, val answer: String)

    private val SHAPES = listOf("🔴", "🔵", "🟢", "🟡", "🟣", "⭐", "🔺", "🟧")

    /** Level 1 repeats two things, level 2 repeats harder groups, level 3 and up counts in steps. */
    fun pattern(level: Int, r: Random = Random.Default): Pattern {
        if (level >= 3) {
            val step = r.nextInt(2, 3 + level.coerceAtMost(7))
            val start = r.nextInt(1, 10)
            val answer = start + step * 4
            val wrong = listOf(answer + 1, answer - 1, answer + step).shuffled(r)
            return Pattern(List(4) { "${start + step * it}" }, (wrong + answer).map { "$it" }.shuffled(r), "$answer")
        }
        val (a, b, c) = SHAPES.shuffled(r)
        val unit = if (level <= 1) listOf(a, b) else listOf(listOf(a, a, b), listOf(a, b, b), listOf(a, b, c)).random(r)
        val length = unit.size * 2 + r.nextInt(unit.size)
        val answer = unit[length % unit.size]
        val others = SHAPES.filter { it != answer }.shuffled(r).take(2)
        return Pattern(List(length) { unit[it % unit.size] }, (others + answer).shuffled(r), answer)
    }

    // ----- Robot Road: plan every move, then watch -----

    enum class Move(val arrow: String, val dx: Int, val dy: Int) { UP("⬆️", 0, -1), DOWN("⬇️", 0, 1), LEFT("⬅️", -1, 0), RIGHT("➡️", 1, 0) }

    /** Cells are numbered left to right, top to bottom. The robot starts bottom left; the flag is top right. */
    class Road(val size: Int, val rocks: Set<Int>) {
        val start = size * (size - 1)
        val goal = size - 1

        /** Where the robot goes; a rock or the edge stops the walk. The last cell equals [goal] when the plan works. */
        fun walk(moves: List<Move>): List<Int> {
            val path = arrayListOf(start)
            for (m in moves) {
                val next = step(path.last(), m) ?: break
                path.add(next)
                if (next == goal) break
            }
            return path
        }

        private fun step(cell: Int, m: Move): Int? {
            val x = cell % size + m.dx
            val y = cell / size + m.dy
            if (x !in 0 until size || y !in 0 until size) return null
            return (y * size + x).takeIf { it !in rocks }
        }

        fun solvable(): Boolean {
            val seen = hashSetOf(start)
            val next = ArrayDeque(listOf(start))
            while (next.isNotEmpty()) {
                val cell = next.removeFirst()
                if (cell == goal) return true
                for (m in Move.entries) step(cell, m)?.let { if (seen.add(it)) next.add(it) }
            }
            return false
        }
    }

    fun road(level: Int, r: Random = Random.Default): Road {
        val size = if (level <= 2) 4 else 5
        val rocks = (level + 1).coerceAtMost(8)
        val free = (0 until size * size).filter { it != size * (size - 1) && it != size - 1 }
        repeat(100) {
            val road = Road(size, free.shuffled(r).take(rocks).toSet())
            if (road.solvable()) return road
        }
        return Road(size, emptySet())
    }

    // ----- Market Hero: give the right change in birr -----

    class Sale(val item: String, val price: Int, val paid: Int, val options: List<Int>) {
        val change = paid - price
    }

    private val GOODS = listOf("🍌 bananas", "🍞 bread", "🥚 eggs", "📒 an exercise book", "✏️ a pencil", "🥛 milk", "🍅 tomatoes", "⚽ a ball")

    fun sale(level: Int, r: Random = Random.Default): Sale {
        val paid = when { level <= 1 -> 10; level == 2 -> 50; level == 3 -> 100; else -> 200 }
        val price = r.nextInt(2, paid)
        val change = paid - price
        val wrong = listOf(change + 1, change - 1, change + 10, change - 10, price).filter { it > 0 && it != change }.distinct().shuffled(r).take(2)
        return Sale(GOODS.random(r), price, paid, (wrong + change).shuffled(r))
    }

    // ----- Hidden Twins: find the matching pairs -----

    private val TWINS = listOf("🐶", "🐱", "🦁", "🐘", "🦒", "🐵", "🐸", "🐠", "🦉", "🐝")

    fun pairs(level: Int) = (level + 2).coerceIn(3, 8)

    fun deck(level: Int, r: Random = Random.Default): List<String> = TWINS.shuffled(r).take(pairs(level)).let { (it + it).shuffled(r) }

    /** Turning cards over to look is part of the game, so only misses beyond one per pair count. */
    fun twinMistakes(misses: Int, level: Int) = (misses - pairs(level)).coerceAtLeast(0)

    // ----- Word Treasure: put the letters in order -----

    class Word(val picture: String, val text: String)

    private val WORDS = listOf(
        Word("🐱", "CAT"), Word("🐶", "DOG"), Word("☀️", "SUN"), Word("🐮", "COW"), Word("🥚", "EGG"), Word("🚌", "BUS"),
        Word("🐟", "FISH"), Word("🌳", "TREE"), Word("📖", "BOOK"), Word("🌙", "MOON"), Word("🥛", "MILK"), Word("🐦", "BIRD"),
        Word("🏠", "HOUSE"), Word("🍞", "BREAD"), Word("🌧️", "CLOUD"), Word("🦁", "LION"), Word("🍎", "APPLE"), Word("💧", "WATER"),
        Word("🏫", "SCHOOL"), Word("🌸", "FLOWER"), Word("🚀", "ROCKET"), Word("🐒", "MONKEY"), Word("🌈", "RAINBOW"), Word("✏️", "PENCIL"),
    )

    private fun lengths(level: Int) = when { level <= 1 -> 3..3; level == 2 -> 4..4; level == 3 -> 4..5; else -> 5..7 }

    /** Different words for every round of a level. */
    fun words(level: Int, count: Int, r: Random = Random.Default): List<Word> = WORDS.filter { it.text.length in lengths(level) }.shuffled(r).take(count)

    /** The word's letters in a different order. */
    fun scramble(word: String, r: Random = Random.Default): List<Char> {
        repeat(20) {
            val mixed = word.toList().shuffled(r)
            if (mixed.joinToString("") != word) return mixed
        }
        return word.toList().reversed()
    }

    // ----- Freeze or Go: tap for green, hold back for red -----

    const val SIGNALS = 10

    fun isGo(r: Random = Random.Default) = r.nextInt(10) < 7

    fun signalMs(level: Int) = (2000L - 150L * (level - 1)).coerceAtLeast(900L)

    // ----- Kind Choices: what would you do? -----

    class Story(val tale: String, val kind: String, val others: List<String>, val why: String)

    val STORIES = listOf(
        Story("A classmate has no lunch today.", "Share some of mine", listOf("Laugh about it", "Look away"), "Sharing helps someone feel they are not alone."),
        Story("Someone you met online asks for your photo.", "Say no and tell my parent", listOf("Send it quickly", "Send it and keep it secret"), "A trusted grown-up can keep you safe. You will not be in trouble for telling."),
        Story("You broke a cup by accident.", "Tell the truth and help clean up", listOf("Hide the pieces", "Say someone else did it"), "Telling the truth takes courage and builds trust."),
        Story("A new child stands alone at break.", "Invite them to play", listOf("Wait for someone else to do it", "Point and whisper"), "One invitation can change someone's whole day."),
        Story("Someone is being teased again and again.", "Stand with them and tell a teacher", listOf("Join in", "Film it"), "Grown-ups can stop bullying, and your friend needs someone beside them."),
        Story("You lose a game you really wanted to win.", "Say well done and try again", listOf("Shout at the winner", "Break the game"), "Losing is how we learn what to practise."),
        Story("A grown-up says: keep this secret from your parents.", "Tell my parent or a trusted adult", listOf("Keep the secret", "Only tell a young friend"), "Safe grown-ups never ask children to keep secrets from their parents."),
        Story("Your grandmother is carrying heavy bags.", "Offer to help", listOf("Walk ahead", "Pretend not to see"), "Small help shows love and respect."),
        Story("You feel very angry with your brother or sister.", "Breathe slowly, then use words", listOf("Hit them", "Destroy their things"), "Calm words get you heard. Everyone feels angry sometimes."),
        Story("You find money on the classroom floor.", "Give it to the teacher", listOf("Put it in my pocket", "Spend it on sweets quickly"), "Someone may be worried about it. Honesty helps them."),
    )

    // ----- Badges: for effort as well as winning -----

    class Badge(val icon: String, val name: String)

    fun badges(stars: Int, levels: Int, gamesTried: Int, perfect: Boolean, keptTrying: Boolean) = listOfNotNull(
        Badge("🥇", "First level").takeIf { levels >= 1 },
        Badge("💎", "Perfect level").takeIf { perfect },
        Badge("💪", "Never gave up").takeIf { keptTrying },
        Badge("🧭", "Explorer: 4 games").takeIf { gamesTried >= 4 },
        Badge("🌟", "30 stars").takeIf { stars >= 30 },
        Badge("🏆", "25 levels").takeIf { levels >= 25 },
    )

    // ----- Stars and the garden -----

    /** Finishing always earns a star; fewer mistakes earn more. */
    fun stars(mistakes: Int) = when { mistakes == 0 -> 3; mistakes <= 2 -> 2; else -> 1 }

    private val PLANTS = listOf("🌱", "🌷", "🌻", "🌳", "🐝", "🌹", "🍓", "🦋", "🌴", "🐞", "🍎", "🐢", "🌵", "🐇", "🍄", "🦜")
    private const val STARS_PER_PLANT = 3

    /** One new thing in the garden for every three stars. */
    fun garden(stars: Int) = List(stars / STARS_PER_PLANT) { PLANTS[it % PLANTS.size] }

    fun starsToNext(stars: Int) = STARS_PER_PLANT - stars % STARS_PER_PLANT
}
