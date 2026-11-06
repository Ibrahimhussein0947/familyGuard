package com.familyguard.child

import org.junit.Assert.*
import org.junit.Test

class LocationReporterTest {
    private val now = 1_000_000_000L
    private fun f(lat: Double, time: Long) = LocationReporter.Fix(lat, 0.0, null, time)

    @Test fun noCandidatesMeansNoFix() {
        assertNull(LocationReporter.pickBest(emptyList(), now, 60_000))
    }

    @Test fun pickTheFreshestAmongUsableOnes() {
        val best = LocationReporter.pickBest(listOf(f(1.0, now - 50_000), f(2.0, now - 10_000), f(3.0, now - 40_000)), now, 60_000)
        assertEquals(2.0, best!!.latitude, 0.0)
    }

    @Test fun everythingOlderThanMaxAgeIsStale() {
        assertNull(LocationReporter.pickBest(listOf(f(1.0, now - 61_000)), now, 60_000))
        assertNotNull(LocationReporter.pickBest(listOf(f(1.0, now - 60_000)), now, 60_000)) // exactly at the boundary is fine
    }

    @Test fun aFixFromTheFutureIsNotUsed() {
        // a clock running ahead should never win just for being "freshest"
        assertNull(LocationReporter.pickBest(listOf(f(1.0, now + 5_000)), now, 60_000))
    }

    @Test fun keepsAccuracyAndCoordinatesAsGiven() {
        val best = LocationReporter.pickBest(listOf(LocationReporter.Fix(30.06, 31.25, 12.5f, now)), now, 60_000)
        assertEquals(30.06, best!!.latitude, 0.0)
        assertEquals(31.25, best.longitude, 0.0)
        assertEquals(12.5f, best.accuracyM)
    }
}
