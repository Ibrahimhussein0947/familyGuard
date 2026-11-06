package com.familyguard.poc

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Simulates "command received from backend". Lifecycle is logged exactly like the real one:
 * RECEIVED -> EXECUTED | FAILED(reason). Arrival of the message is NOT treated as execution.
 *
 * adb shell am broadcast -n com.familyguard.poc/.CommandReceiver -a com.familyguard.poc.COMMAND
 *   --es id c1 --es type BLOCK_APPLICATION --es pkg com.android.chrome
 */
class CommandReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
        val id = i.getStringExtra("id") ?: "no-id"
        val type = i.getStringExtra("type") ?: return
        val pkg = i.getStringExtra("pkg") ?: return
        Store.log(c, "[$id] RECEIVED $type $pkg")
        val r = when (type) {
            "BLOCK_APPLICATION" -> Enforcement.block(c, pkg)
            "UNBLOCK_APPLICATION" -> Enforcement.unblock(c, pkg)
            else -> Result(false, "-", "UNKNOWN_TYPE")
        }
        Store.log(c, "[$id] " + (if (r.ok) "EXECUTED" else "FAILED") + " tier=" + r.tier + " " + r.detail)
    }
}
