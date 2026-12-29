package com.familyguard.child

/**
 * MindVault, Logic Gates world, with no Android in it. The server makes each puzzle and checks the presses again:
 * what is worked out here is only what the child sees.
 */
object VaultRules {
    /** The same gap the server insists on, with a little to spare. */
    const val MIN_GAP_MS = 100L
    const val MAX_MOVES = 200

    class Move(val switch: Int, val at: Long)

    /** One game on one puzzle. [switches] lists the lamps each switch flips. */
    class Game(val switches: List<List<Int>>, start: List<Boolean>) {
        val lit = start.toMutableList()
        val moves = ArrayList<Move>()
        val open get() = lit.all { it }

        /** False if the press does not count: the vault is open, it came too soon, or there have been too many. */
        fun press(switch: Int, at: Long): Boolean {
            if (open || moves.size >= MAX_MOVES || (moves.isNotEmpty() && at - moves.last().at < MIN_GAP_MS)) return false
            for (lamp in switches[switch]) lit[lamp] = !lit[lamp]
            moves.add(Move(switch, at))
            return true
        }
    }
}
