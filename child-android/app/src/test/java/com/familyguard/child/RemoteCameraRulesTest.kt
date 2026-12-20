package com.familyguard.child

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class RemoteCameraRulesTest {
    private fun payload(kind: String, facing: String, seconds: Int? = null, by: String? = "Sara") =
        JSONObject().put("kind", kind).put("facing", facing).apply { seconds?.let { put("seconds", it) }; by?.let { put("requestedBy", it) } }

    @Test fun readsAPhotoRequestAndIgnoresAnyLength() {
        val r = CaptureRequest.parse("CAPTURE_PHOTO", payload("PHOTO", "BACK", 50), 15)!!
        assertEquals(CaptureKind.PHOTO, r.kind); assertEquals(Facing.BACK, r.facing); assertEquals(0, r.seconds); assertEquals("Sara", r.by)
    }

    @Test fun aVideoIsNeverLongerThanTheParentAllowedOrTheAbsoluteLimit() {
        assertEquals(15, CaptureRequest.parse("RECORD_VIDEO", payload("VIDEO", "FRONT", 60), 15)!!.seconds)
        assertEquals(3, CaptureRequest.parse("RECORD_VIDEO", payload("VIDEO", "FRONT", 1), 15)!!.seconds)
        assertEquals(10, CaptureRequest.parse("RECORD_VIDEO", payload("VIDEO", "FRONT"), 15)!!.seconds)
        assertEquals(60, CaptureRequest.parse("RECORD_VIDEO", payload("VIDEO", "FRONT", 60), 600)!!.seconds)
    }

    @Test fun anythingUnclearIsRefusedNotGuessed() {
        assertNull(CaptureRequest.parse("CAPTURE_PHOTO", null, 15))
        assertNull(CaptureRequest.parse("CAPTURE_PHOTO", payload("VIDEO", "FRONT"), 15)) // type and payload disagree
        assertNull(CaptureRequest.parse("CAPTURE_PHOTO", payload("PHOTO", "SIDE"), 15))
        assertNull(CaptureRequest.parse("LOCATE_NOW", payload("PHOTO", "FRONT"), 15))
        assertNull(CaptureRequest.parse("RECORD_VIDEO", JSONObject(), 15))
    }

    @Test fun namesWhoAskedEvenWhenTheNameIsMissingOrLong() {
        assertEquals("A guardian", CaptureRequest.parse("CAPTURE_PHOTO", payload("PHOTO", "FRONT", by = null), 15)!!.by)
        assertEquals(40, CaptureRequest.parse("CAPTURE_PHOTO", payload("PHOTO", "FRONT", by = "x".repeat(200)), 15)!!.by.length)
    }

    @Test fun theFeatureIsOffUnlessTheSignedPolicySaysOn() {
        assertTrue(!RemoteCameraPolicy.enabled(null))
        assertTrue(!RemoteCameraPolicy.enabled(JSONObject()))
        assertTrue(RemoteCameraPolicy.enabled(JSONObject("""{"remoteCamera":{"enabled":true,"maxVideoSeconds":20}}""")))
        assertEquals(20, RemoteCameraPolicy.maxSeconds(JSONObject("""{"remoteCamera":{"enabled":true,"maxVideoSeconds":20}}""")))
        assertEquals(15, RemoteCameraPolicy.maxSeconds(null))
        assertEquals(60, RemoteCameraPolicy.maxSeconds(JSONObject("""{"remoteCamera":{"maxVideoSeconds":900}}""")))
    }

    @Test fun theChildsOwnSwitchComesFirstAndEveryRefusalHasACode() {
        fun gate(policy: Boolean = true, consent: Boolean = true, perm: Boolean = true, front: Boolean = true, back: Boolean = true, f: Facing = Facing.FRONT) =
            CaptureGate.refusal(policy, consent, perm, front, back, f)
        assertNull(gate())
        assertEquals("CONSENT_OFF", gate(consent = false, policy = false)) // child's switch wins over the parent's setting
        assertEquals("FEATURE_OFF", gate(policy = false))
        assertEquals("CAMERA_PERMISSION_MISSING", gate(perm = false))
        assertEquals("NO_FRONT_CAMERA", gate(front = false))
        assertEquals("NO_BACK_CAMERA", gate(back = false, f = Facing.BACK))
        assertNull(gate(front = false, f = Facing.BACK)) // only the camera asked for matters
    }

    @Test fun aRunningCaptureIsNotStartedTwiceButACutShortOneIsReported() {
        val t0 = 1_000_000L
        assertEquals(CaptureGuard.Verdict.START, CaptureGuard.decide(null, t0, 10))
        assertEquals(CaptureGuard.Verdict.IN_PROGRESS, CaptureGuard.decide(t0, t0 + 20_000, 10))
        assertEquals(CaptureGuard.Verdict.IN_PROGRESS, CaptureGuard.decide(t0, t0 + 10_000 + CaptureGuard.SLACK_MS - 1, 10))
        assertEquals(CaptureGuard.Verdict.INTERRUPTED, CaptureGuard.decide(t0, t0 + 10_000 + CaptureGuard.SLACK_MS, 10))
    }

    @Test fun theChildCanReadAHistoryThatKeepsTheNewestThirty() {
        var stored: String? = null
        for (i in 1..40) stored = CaptureHistory.add(stored, HistoryEntry(i.toLong(), CaptureKind.PHOTO, Facing.FRONT, "Sara", "SENT"))
        val list = CaptureHistory.read(stored)
        assertEquals(CaptureHistory.MAX, list.size)
        assertEquals(40L, list.first().at)
        assertEquals(11L, list.last().at)
        assertTrue(CaptureHistory.read("not json").isEmpty())
        assertTrue(CaptureHistory.read(null).isEmpty())
    }

    @Test fun historyLinesSaySoPlainly() {
        val sent = CaptureHistory.line(HistoryEntry(1, CaptureKind.VIDEO, Facing.BACK, "Sara", "SENT"), "14:02")
        assertEquals("14:02  Sara asked for a video with the back camera: sent to your family", sent)
        val failed = CaptureHistory.line(HistoryEntry(1, CaptureKind.PHOTO, Facing.FRONT, "Sara", "FAILED:BLOCKED_BY_ANDROID"), "09:00")
        assertTrue(failed.contains("Android did not open the camera"))
        assertNotNull(HistoryEntry.fromJson(HistoryEntry(5, CaptureKind.PHOTO, Facing.FRONT, "A", "SENT").toJson()))
        assertNull(HistoryEntry.fromJson(JSONObject().put("at", 1).put("kind", "AUDIO").put("facing", "FRONT")))
    }

    @Test fun checksumMatchesTheKnownSha256() {
        assertEquals("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", Hex.sha256("abc".toByteArray()))
    }
}
