package com.familyguard.child

import kotlin.random.Random

/**
 * The harder games for preparatory students (Grades 11 and 12), with no Android in them so they can be tested.
 * Each has [LEVELS] levels in five stages of six; numbers and topics get harder as the levels rise.
 */
object ChallengeRules {
    const val LEVELS = 30
    const val ROUNDS = 8
    /** A level is passed with at most this many wrong answers. */
    const val ALLOWED_MISTAKES = 2

    /** [why] is shown after answering, so a mistake teaches something. */
    class Question(val ask: String, val big: String, val options: List<String>, val answer: String, val why: String)

    fun stage(level: Int) = (level.coerceIn(1, LEVELS) - 1) / 6

    fun passed(mistakes: Int) = mistakes <= ALLOWED_MISTAKES

    private fun numeric(ask: String, big: String, answer: Int, why: String, r: Random, unit: String = ""): Question {
        val near = listOf(answer + 1, answer - 1, answer + 2, answer - 2, answer + 10, answer - 10, answer * 2, -answer)
        val wrong = near.filter { it != answer }.distinct().shuffled(r).take(3)
        fun show(n: Int) = "$n$unit"
        return Question(ask, big, (wrong + answer).map(::show).shuffled(r), show(answer), why)
    }

    private fun signed(n: Int) = if (n < 0) "− ${-n}" else "+ $n"

    // ----- Math Master: algebra, logarithms, series and derivatives -----

    fun math(level: Int, r: Random = Random.Default): Question {
        val step = (level.coerceIn(1, LEVELS) - 1) % 6
        return when (stage(level)) {
            0 -> {
                val x = r.nextInt(2, 10 + step * 3); val a = r.nextInt(2, 5 + step); val b = r.nextInt(1, 20 + step * 5)
                numeric("Solve for x.", "${a}x + $b = ${a * x + b}", x, "Take away $b, then divide by $a.", r)
            }
            1 -> {
                val p = r.nextInt(2, 7 + step); val q = r.nextInt(-6 - step, p)
                numeric("What is the larger root?", "x² ${signed(-(p + q))}x ${signed(p * q)} = 0", p, "It factorises as (x ${signed(-p)})(x ${signed(-q)}) = 0.", r)
            }
            2 -> {
                val base = listOf(2, 3, 5).random(r)
                val top = when (base) { 2 -> 6 + step / 2; 3 -> 5; else -> 4 }
                val m = r.nextInt(2, top + 1); val n = r.nextInt(1, 4)
                var power = 1; repeat(m) { power *= base }
                var other = 1; repeat(n) { other *= base }
                numeric("Work out the value.", "log base $base of $power + log base $base of $other", m + n, "$power = $base to the power $m and $other = $base to the power $n, so the sum is $m + $n.", r)
            }
            3 -> if (r.nextBoolean()) {
                val first = r.nextInt(1, 8); val d = r.nextInt(2, 5 + step); val n = 2 * r.nextInt(3, 7)
                val sum = n * (2 * first + (n - 1) * d) / 2
                numeric("Add up the first $n terms.", "$first, ${first + d}, ${first + 2 * d}, …", sum, "Sum = n/2 × (2×$first + ($n − 1)×$d).", r)
            } else {
                val first = r.nextInt(1, 6); val ratio = r.nextInt(2, 4); val n = r.nextInt(4, 7)
                var term = first; repeat(n - 1) { term *= ratio }
                numeric("Find term number $n.", "$first, ${first * ratio}, ${first * ratio * ratio}, …", term, "Each term is $ratio times the one before.", r)
            }
            else -> {
                val a = r.nextInt(1, 4 + step / 2); val n = r.nextInt(2, 4); val b = r.nextInt(-9, 10); val k = r.nextInt(1, 4 + step / 2)
                var power = 1; repeat(n - 1) { power *= k }
                val f = "${a}x${if (n == 2) "²" else "³"} ${signed(b)}x"
                numeric("f(x) = $f", "What is f′($k)?", a * n * power + b, "f′(x) = ${a * n}x${if (n == 2) "" else "²"} ${signed(b)}.", r)
            }
        }
    }

    // ----- Logic Series: find the rule, then the next number -----

    fun series(level: Int, r: Random = Random.Default): Question {
        val step = (level.coerceIn(1, LEVELS) - 1) % 6
        val start = r.nextInt(1, 6 + step * 2); val d = r.nextInt(2, 6 + step)
        val (terms, why) = when (stage(level)) {
            0 -> List(6) { start + d * it } to "Add $d each time."
            1 -> {
                val ratio = r.nextInt(2, 4)
                generateSequence(start) { it * ratio }.take(6).toList() to "Multiply by $ratio each time."
            }
            2 -> List(6) { start + it * it * (1 + step / 3) + it * d } to "The gap between terms grows by the same amount each time."
            3 -> generateSequence(start to start + d) { (a, b) -> b to a + b }.map { it.first }.take(7).toList() to "Each term is the two before it added together."
            else -> {
                val other = r.nextInt(20, 40); val e = r.nextInt(3, 8)
                List(8) { if (it % 2 == 0) start + d * (it / 2) else other - e * (it / 2) } to "Two series take turns: one adds $d, the other takes away $e."
            }
        }
        return numeric("What comes next?", terms.dropLast(1).joinToString(",  ") + ",  ?", terms.last(), why, r)
    }

    // ----- Physics Lab: work out the quantity -----

    fun physics(level: Int, r: Random = Random.Default): Question {
        val step = (level.coerceIn(1, LEVELS) - 1) % 6
        val top = 6 + step * 2
        val m = r.nextInt(2, top); val v = r.nextInt(2, top); val t = r.nextInt(2, 8); val a = r.nextInt(2, 6)
        fun q(text: String, answer: Int, unit: String, formula: String) = numeric("Physics", text, answer, formula, r, " $unit")
        return when (stage(level)) {
            0 -> if (r.nextBoolean()) q("A runner covers ${v * t} m in $t s. What is the speed?", v, "m/s", "speed = distance ÷ time")
                else q("A force pushes a $m kg box with acceleration $a m/s². What is the force?", m * a, "N", "F = m × a")
            1 -> if (r.nextBoolean()) q("A car at $v m/s speeds up at $a m/s² for $t s. What is its final speed?", v + a * t, "m/s", "v = u + a × t")
                else q("What is the momentum of a $m kg ball moving at $v m/s?", m * v, "kg·m/s", "p = m × v")
            2 -> if (r.nextBoolean()) q("What is the kinetic energy of a ${2 * m} kg object at $v m/s?", m * v * v, "J", "KE = ½ × m × v²")
                else q("A force of ${m * a} N moves a crate $t m along the force. How much work is done?", m * a * t, "J", "W = F × d")
            3 -> when (r.nextInt(3)) {
                0 -> q("A current of $a A flows through a $m Ω resistor. What is the voltage?", a * m, "V", "V = I × R")
                1 -> q("A device uses $a A at ${v * 10} V. What is its power?", a * v * 10, "W", "P = V × I")
                else -> {
                    val k = r.nextInt(1, 5 + step)
                    q("Resistors of ${3 * k} Ω and ${6 * k} Ω are in parallel. What is the total resistance?", 2 * k, "Ω", "1/R = 1/R₁ + 1/R₂")
                }
            }
            else -> if (r.nextBoolean()) q("From $v m/s, a body accelerates at ${2 * a} m/s² for $t s. How far does it go?", v * t + a * t * t, "m", "s = ut + ½at²")
                else q("A $m kg stone is ${v * 2} m high. Take g = 10 m/s². What is its potential energy?", m * 10 * v * 2, "J", "PE = m × g × h")
        }
    }

    // ----- Element Lab: symbols, atomic numbers and particles -----

    private class Element(val name: String, val symbol: String, val number: Int, val mass: Int)

    private val ELEMENTS = listOf(
        "Hydrogen H 1 1", "Helium He 2 4", "Carbon C 6 12", "Nitrogen N 7 14", "Oxygen O 8 16", "Fluorine F 9 19", "Neon Ne 10 20",
        "Sodium Na 11 23", "Magnesium Mg 12 24", "Aluminium Al 13 27", "Silicon Si 14 28", "Phosphorus P 15 31", "Sulfur S 16 32",
        "Chlorine Cl 17 35", "Argon Ar 18 40", "Potassium K 19 39", "Calcium Ca 20 40", "Chromium Cr 24 52", "Manganese Mn 25 55",
        "Iron Fe 26 56", "Cobalt Co 27 59", "Nickel Ni 28 59", "Copper Cu 29 64", "Zinc Zn 30 65", "Bromine Br 35 80",
        "Silver Ag 47 108", "Tin Sn 50 119", "Iodine I 53 127", "Barium Ba 56 137", "Gold Au 79 197", "Mercury Hg 80 201", "Lead Pb 82 207",
    ).map { val (n, s, z, a) = it.split(" "); Element(n, s, z.toInt(), a.toInt()) }

    fun element(level: Int, r: Random = Random.Default): Question {
        val stage = stage(level)
        val pool = ELEMENTS.take(listOf(17, 25, 32, 25, 32)[stage])
        val e = pool.random(r)
        fun pick(ask: String, big: String, right: String, all: List<String>, why: String) =
            Question(ask, big, (all.filter { it != right }.distinct().shuffled(r).take(3) + right).shuffled(r), right, why)
        val fact = "${e.name} is ${e.symbol}, atomic number ${e.number}."
        return when (stage) {
            0 -> pick("What is the symbol of this element?", e.name, e.symbol, pool.map { it.symbol }, fact)
            1 -> pick("Which element has this symbol?", e.symbol, e.name, pool.map { it.name }, fact)
            2 -> pick("Which element has this atomic number?", "${e.number}", e.name, pool.map { it.name }, fact)
            3 -> numeric("How many neutrons?", "${e.symbol} with mass number ${e.mass} and atomic number ${e.number}", e.mass - e.number, "neutrons = mass number − atomic number", r)
            else -> {
                val ion = listOf("Na⁺" to 10, "Mg²⁺" to 10, "Al³⁺" to 10, "F⁻" to 10, "O²⁻" to 10, "Cl⁻" to 18, "S²⁻" to 18, "K⁺" to 18, "Ca²⁺" to 18, "Br⁻" to 36, "Fe²⁺" to 24, "Fe³⁺" to 23, "Cu²⁺" to 27, "Zn²⁺" to 28, "Ag⁺" to 46).random(r)
                numeric("How many electrons are in this ion?", ion.first, ion.second, "Start from the atomic number; take away one for each + and add one for each −.", r)
            }
        }
    }

    // ----- Word Scholar: the English of entrance examinations -----

    private class Entry(val word: String, val same: String, val opposite: String)

    private val WORDS = listOf(
        "abundant plentiful scarce", "brief short lengthy", "cautious careful reckless", "decline decrease increase", "eager keen reluctant",
        "fragile delicate sturdy", "generous giving stingy", "hostile unfriendly welcoming", "immense huge tiny", "vital essential trivial",
        "accurate precise wrong", "expand enlarge shrink", "permit allow forbid", "conceal hide reveal", "humble modest arrogant",
        "diligent hardworking lazy", "obscure unclear obvious", "rigid stiff flexible", "temporary passing permanent", "novel new familiar",
        "benevolent kind cruel", "candid frank evasive", "diminish lessen grow", "empirical observed theoretical", "feasible possible impractical",
        "inevitable unavoidable preventable", "meticulous thorough careless", "prudent wise foolish", "resilient tough weak", "scrutinise examine ignore",
        "ambiguous vague clear", "coherent logical muddled", "deficient lacking sufficient", "lucid plain confusing", "mitigate ease worsen",
    ).map { val (w, s, o) = it.split(" "); Entry(w, s, o) }

    fun word(level: Int, r: Random = Random.Default): Question {
        val stage = stage(level)
        val pool = WORDS.take(listOf(15, 25, 25, 35, 35)[stage])
        val e = pool.random(r)
        val opposite = when (stage) { 0 -> false; 1 -> r.nextBoolean(); 2 -> true; else -> r.nextBoolean() }
        val right = if (opposite) e.opposite else e.same
        val others = pool.filter { it !== e }.shuffled(r).take(3).map { if (opposite) it.opposite else it.same }
        return Question(if (opposite) "Choose the opposite of" else "Choose the word that means the same as", e.word, (others + right).shuffled(r), right, "${e.word}: the same as ${e.same}, the opposite of ${e.opposite}.")
    }

    // ----- Code Breaker: deduce the secret digits -----

    fun codeLength(level: Int) = listOf(3, 4, 4, 5, 5)[stage(level)]
    fun codeTries(level: Int) = listOf(8, 10, 9, 12, 10)[stage(level)]

    /** Different digits, so every hint means one thing. */
    fun code(level: Int, r: Random = Random.Default): String = (0..9).shuffled(r).take(codeLength(level)).joinToString("")

    /** How many digits are in the right place, and how many are in the code but somewhere else. */
    fun hint(secret: String, guess: String): Pair<Int, Int> {
        val placed = secret.indices.count { secret[it] == guess[it] }
        return placed to guess.count { it in secret } - placed
    }

    /** Cracking the code always passes; guessing with tries to spare earns more stars. */
    fun codeMistakes(used: Int, level: Int) = when { used <= codeTries(level) / 2 -> 0; used <= codeTries(level) * 3 / 4 -> 1; else -> ALLOWED_MISTAKES }
}
