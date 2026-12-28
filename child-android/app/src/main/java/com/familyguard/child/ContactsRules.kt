package com.familyguard.child

/** The pure part of "My contacts": turning what the phone has saved into what can be shown, shared and blocked. */
object ContactsRules {
    const val MAX_SHARED = 600

    data class Person(val name: String, val phones: List<String>)

    /** Digits with an optional leading +, or null for anything too short or long to block (short codes, emergency numbers). */
    fun clean(raw: String): String? {
        val t = raw.trim()
        val digits = t.filter { it in '0'..'9' }
        return if (digits.length in 7..15) (if (t.startsWith("+")) "+" else "") + digits else null
    }

    /** One entry per name, in alphabetical order, each number once. Rows are (name, number) as the phone stores them. */
    fun people(rows: List<Pair<String, String>>): List<Person> =
        rows.mapNotNull { (name, raw) -> clean(raw)?.let { name.trim().ifEmpty { it }.take(60) to it } }
            .groupBy({ it.first }, { it.second })
            .map { (name, phones) -> Person(name, phones.distinctBy { it.takeLast(9) }) }
            .sortedBy { it.name.lowercase() }

    fun matches(p: Person, query: String): Boolean {
        val q = query.trim()
        return q.isEmpty() || p.name.contains(q, ignoreCase = true) || p.phones.any { it.contains(q) }
    }
}
