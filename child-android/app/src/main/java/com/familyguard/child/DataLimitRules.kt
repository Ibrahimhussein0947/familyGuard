package com.familyguard.child

import org.json.JSONObject

/** When the daily mobile data limit cuts the internet. No Android types, so it is unit-tested. */
object DataLimitRules {
    /** 1 MB is 1,000,000 bytes, the same as the amounts both apps show. */
    fun limitBytes(policy: JSONObject?): Long? {
        if (policy == null || policy.isNull("dataLimitMb")) return null
        val mb = policy.optLong("dataLimitMb", 0)
        return if (mb > 0) mb * 1_000_000 else null
    }

    /** Only mobile data is cut: on Wi-Fi the phone works as usual. */
    fun shouldCut(limitBytes: Long?, usedBytes: Long, onMobile: Boolean): Boolean =
        limitBytes != null && onMobile && usedBytes >= limitBytes
}
