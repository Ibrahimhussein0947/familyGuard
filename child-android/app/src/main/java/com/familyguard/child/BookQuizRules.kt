package com.familyguard.child

import kotlin.random.Random

/** Games made from the questions staff approved in the admin panel. No Android here, so it can be tested. */
object BookQuizRules {
    data class Item(val subject: String, val topic: String, val difficulty: String, val text: String, val options: List<String>, val answer: Int, val why: String)

    /** A subject gets its own game once it has enough questions for one level. */
    fun subjects(bank: List<Item>): List<String> = bank.groupBy { it.subject }.filter { it.value.size >= ChallengeRules.ROUNDS }.keys.sorted()

    private fun rank(difficulty: String) = when (difficulty) { "EASY" -> 0; "HARD" -> 2; else -> 1 }

    /** Levels 1 to 10 start with easy questions, 11 to 20 with medium, 21 to 30 with hard; the nearest fill any gap. */
    fun pick(bank: List<Item>, subject: String, level: Int, r: Random = Random.Default): List<Item> {
        val wanted = (level.coerceIn(1, ChallengeRules.LEVELS) - 1) / 10
        return bank.filter { it.subject == subject }.shuffled(r).sortedBy { kotlin.math.abs(rank(it.difficulty) - wanted) }
            .take(ChallengeRules.ROUNDS).shuffled(r)
    }

    fun question(i: Item, r: Random = Random.Default) =
        ChallengeRules.Question(i.topic, i.text, i.options.shuffled(r), i.options[i.answer], i.why)

    /** A piece of an approved book page or video transcript. */
    data class Passage(val subject: String, val topic: String, val source: String, val text: String)
    /** One sentence of a passage with a word to find. */
    data class Clue(val subject: String, val topic: String, val source: String, val sentence: String, val word: String)

    private val common = ("about above after again against almost along also although always among another around because before being " +
        "below between called cannot could during either enough every example first following found from given however itself " +
        "might neither never other others often only rather second several should since still their there these thing things " +
        "third those though through together under until using usually where whether which while whose within without would").split(" ").toSet()
    private val wordPattern = Regex("[A-Za-z]{5,}")

    /** One clue for each sentence that is a sensible length and has a word worth asking about. */
    fun clues(passages: List<Passage>): List<Clue> = passages.flatMap { p ->
        p.text.split(Regex("(?<=[.!?])\\s+|\\n+")).map { it.trim() }.filter { it.length in 40..220 }.mapNotNull { sentence ->
            // the longest uncommon word is usually the idea the sentence is about
            val word = wordPattern.findAll(sentence).map { it.value }.filter { it.lowercase() !in common }.maxByOrNull { it.length }
            word?.let { Clue(p.subject, p.topic, p.source, sentence, it) }
        }
    }.distinctBy { it.sentence }

    private fun words(clues: List<Clue>, subject: String) = clues.filter { it.subject == subject }.map { it.word.lowercase() }.distinct()

    fun clueSubjects(clues: List<Clue>): List<String> = clues.map { it.subject }.distinct().sorted()
        .filter { s -> clues.count { it.subject == s } >= ChallengeRules.ROUNDS && words(clues, s).size >= 6 }

    /** The sentence with the word hidden. Later levels offer more words to choose from: three, then four, then five. */
    fun question(c: Clue, clues: List<Clue>, level: Int, r: Random = Random.Default): ChallengeRules.Question {
        val wrong = words(clues, c.subject).filter { it != c.word.lowercase() }.shuffled(r).take(2 + (level.coerceIn(1, ChallengeRules.LEVELS) - 1) / 10)
        val hidden = c.sentence.replace(Regex("\\b${c.word}\\b", RegexOption.IGNORE_CASE), "_____")
        val answer = c.word.lowercase()
        return ChallengeRules.Question("${c.topic}: find the missing word", hidden, (wrong + answer).shuffled(r), answer, "From ${c.source}: ${c.sentence}")
    }

    fun title(subject: String) = when (subject) {
        "math" -> "Math"; "english" -> "English"; "science" -> "General Science"
        else -> subject.replaceFirstChar { it.uppercase() }
    }
}
