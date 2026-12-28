package com.familyguard.child

import kotlin.random.Random

/** The questions of one day's climb. Everyone gets the same ones, so the race is fair. */
object ClimbRules {
    fun questions(day: String, count: Int): List<ChallengeRules.Question> {
        val kinds = listOf(ChallengeRules::math, ChallengeRules::series, ChallengeRules::physics, ChallengeRules::element, ChallengeRules::word)
        // easy at the foot of the mountain, harder near the top
        return List(count) { i -> kinds[i % kinds.size](1 + i * 3, Random(day.hashCode() * 31 + i)) }
    }
}
