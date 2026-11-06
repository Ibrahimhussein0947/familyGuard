package com.familyguard.child

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class UsageAggregatorTest {
    private val min = 60_000L
    private val start = 1_000_000L * min
    private val end = start + 24 * 60 * min

    private fun r(p: String, t: Long) = UsageEv(p, true, t)
    private fun p(p: String, t: Long) = UsageEv(p, false, t)
    private fun agg(vararg e: UsageEv) = UsageAggregator.aggregate(e.toList(), start, end).associateBy { it.pkg }

    @Test fun sumsSessionsAndCountsLaunches() {
        val a = agg(r("a.b", start + 10 * min), p("a.b", start + 20 * min), r("a.b", start + 30 * min), p("a.b", start + 35 * min))
        assertEquals(15 * min, a["a.b"]!!.foregroundMs)
        assertEquals(2, a["a.b"]!!.launches)
    }

    @Test fun appStillOpenAtEndIsCountedUpToEnd() {
        val a = agg(r("a.b", end - 5 * min))
        assertEquals(5 * min, a["a.b"]!!.foregroundMs)
    }

    @Test fun appOpenAtMidnightIsCountedFromStartWithoutALaunch() {
        val a = agg(r("a.b", start - 10 * min), p("a.b", start + 4 * min))
        assertEquals(4 * min, a["a.b"]!!.foregroundMs)
        assertEquals(0, a["a.b"]!!.launches)
    }

    @Test fun missingPauseIsClosedWhenAnotherAppResumes() {
        val a = agg(r("a.b", start + 10 * min), r("c.d", start + 15 * min), p("c.d", start + 18 * min))
        assertEquals(5 * min, a["a.b"]!!.foregroundMs)
        assertEquals(3 * min, a["c.d"]!!.foregroundMs)
    }

    @Test fun duplicateResumeDoesNotDoubleCount() {
        val a = agg(r("a.b", start + 10 * min), r("a.b", start + 12 * min), p("a.b", start + 20 * min))
        assertEquals(10 * min, a["a.b"]!!.foregroundMs)
        assertEquals(1, a["a.b"]!!.launches)
    }

    @Test fun latePauseAfterAnotherAppResumedDoesNotReopenTheApp() {
        // Real devices sometimes deliver "A paused" after "B resumed". That must not add time from midnight.
        val a = agg(r("a.b", start + 100 * min), r("c.d", start + 110 * min), p("a.b", start + 111 * min), p("c.d", start + 120 * min))
        assertEquals(10 * min, a["a.b"]!!.foregroundMs)
        assertEquals(10 * min, a["c.d"]!!.foregroundMs)
    }

    @Test fun repeatedPausesAddNothing() {
        val a = agg(r("a.b", start + 100 * min), p("a.b", start + 110 * min), p("a.b", start + 300 * min), p("a.b", start + 600 * min))
        assertEquals(10 * min, a["a.b"]!!.foregroundMs)
    }

    @Test fun totalForOneDayCanNeverExceedElapsedTime() {
        val evs = (0 until 200).flatMap { i -> listOf(r("a.b", start + i * 5 * min), p("c.d", start + i * 5 * min + 2 * min), p("a.b", start + i * 5 * min + 3 * min)) }
        val total = UsageAggregator.aggregate(evs, start, end).sumOf { it.foregroundMs }
        assertTrue(total <= end - start)
    }

    @Test fun neverExceedsOneDayAndSortsByUsage() {
        val a = UsageAggregator.aggregate(listOf(r("a.b", start), r("c.d", end - min)), start, end)
        assertEquals("a.b", a.first().pkg)
        assertTrue(a.all { it.foregroundMs <= 86_400_000L })
    }
}
