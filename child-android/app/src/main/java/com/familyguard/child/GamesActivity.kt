package com.familyguard.child

import android.app.Activity
import android.content.Context
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.Gravity
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.time.ZoneId

/**
 * Brain Garden: small games that work offline. FamilyGuard itself is never blocked, so the games keep their own rules:
 * the daily minutes the parent chose, resting whenever their rules would block a game, and off when they switch games off.
 */
class GamesActivity : Activity() {
    private lateinit var col: LinearLayout
    private val main = Handler(Looper.getMainLooper())
    private val prefs by lazy { getSharedPreferences("brain_garden", Context.MODE_PRIVATE) }
    private var tickedAt = 0L
    private var resting = false
    /** Changes with every new screen, so a delayed step from an old one does nothing. */
    private var screen = 0
    /** A timed game is on screen, so leaving the app must stop it. */
    private var timed = false
    private var interrupted = false

    private class Game(val key: String, val icon: String, val name: String, val about: String, val colour: String, val rounds: Int = GameRules.ROUNDS)

    private val detective = Game("shapes", "🕵️", "Shape Detective", "Find what comes next", "#7B3FE4")
    private val robot = Game("robot", "🤖", "Robot Road", "Plan the moves to the flag", "#1F8A70")
    private val market = Game("market", "🛒", "Market Hero", "Give the right change", "#D9661F")
    private val twins = Game("twins", "🃏", "Hidden Twins", "Remember and match the pairs", "#C2417A", 1)
    private val treasure = Game("words", "💰", "Word Treasure", "Put the letters in order", "#2F6BFF")
    private val freeze = Game("freeze", "🚦", "Freeze or Go", "Tap green, freeze on red", "#2E7D32", GameRules.SIGNALS)
    private val kind = Game("kind", "💛", "Kind Choices", "What would you do?", "#A8720A")
    private val games by lazy { listOf(detective, robot, market, twins, treasure, freeze, kind) }
    /** Picked once for a whole level, so nothing repeats inside it. */
    private var words = emptyList<GameRules.Word>()
    private var stories = emptyList<GameRules.Story>()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        col = Ui.column(this)
        setContentView(ScrollView(this).apply { addView(col); Ui.applyInsets(this) })
        home()
    }

    override fun onResume() {
        super.onResume()
        tickedAt = SystemClock.elapsedRealtime()
        if (interrupted) { interrupted = false; home() }
        tick.run()
    }

    override fun onPause() {
        count()
        main.removeCallbacks(tick)
        if (timed) { screen++; timed = false; interrupted = true }
        super.onPause()
    }

    private val tick = object : Runnable {
        override fun run() {
            count()
            val why = whyResting()
            if (why != null && !resting) rest(why) else if (why == null && resting) home()
            main.postDelayed(this, 5_000)
        }
    }

    // ----- time and rules -----

    private fun now() = System.currentTimeMillis() + Store.clockSkewMs(this)
    private fun playedToday() = prefs.getLong("played:${Device.dateString(now())}", 0L)

    private fun count() {
        val at = SystemClock.elapsedRealtime()
        if (!resting && tickedAt > 0) prefs.edit().putLong("played:${Device.dateString(now())}", playedToday() + (at - tickedAt)).apply()
        tickedAt = at
    }

    /** The parent's bedtime, school, study and daily limits apply to these games as to any other game. */
    private fun whyResting(): String? {
        val policy = Store.policy(this)
        if (policy?.optBoolean("controlsAllowed", true) == false) return "Games open once you allow your parent's rules on the first screen."
        if (policy?.optBoolean("gamesEnabled", true) == false) return "Your parent has switched the games off."
        if (policy != null) {
            val essential = Device.essentialPackages(this)
            val usage = if (Enforcement.hasUsageAccess(this)) Device.usageForDay(this, 0).associate { it.pkg to it.foregroundMs } else emptyMap()
            val block = runCatching {
                PolicyEngine(policy, ZoneId.systemDefault()).check(
                    "brain.garden", now(), usage, { if (it == "brain.garden") "games" else Device.categoryOf(this, it) }, { it in essential },
                )
            }.getOrNull()
            if (block != null) return "${block.title}. ${block.detail}"
        }
        return if (playedToday() >= dailyMs()) "You played for ${dailyMs() / 60_000} minutes today. See you tomorrow!" else null
    }

    private fun dailyMs() = (Store.policy(this)?.optInt("gamesMinutes", GameRules.DAILY_MINUTES) ?: GameRules.DAILY_MINUTES) * 60_000L

    private fun rest(why: String) {
        page("The garden is resting 🌙")
        resting = true
        col.addView(Ui.body(this, why, Ui.NAVY).apply { textSize = 17f })
        showGarden()
        col.addView(Ui.button(this, "Close") { finish() })
    }

    // ----- screens -----

    private fun page(title: String) {
        screen++
        resting = false
        timed = false
        col.removeAllViews()
        col.addView(Ui.title(this, title))
    }

    private fun home() {
        whyResting()?.let { rest(it); return }
        page("Brain Garden 🌼")
        val left = ((dailyMs() - playedToday()) / 60_000).coerceAtLeast(1)
        col.addView(Ui.body(this, "Play, earn stars and grow your garden. $left minutes left today.", Ui.MUTED))
        showGarden()
        for (g in games) col.addView(tile(g))
        showBadges()
        col.addView(Ui.button(this, "Close", Ui.Kind.QUIET) { finish() })
    }

    private fun showGarden() {
        val stars = prefs.getInt("stars", 0)
        col.addView(LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = round(Color.parseColor("#DFF3E0"))
            setPadding(Ui.dp(context, 16), Ui.dp(context, 14), Ui.dp(context, 16), Ui.dp(context, 14))
            addView(label("⭐ $stars stars", 20f, Ui.NAVY))
            addView(label(GameRules.garden(stars).takeLast(32).joinToString(" ").ifEmpty { "Your garden is waiting for its first seed." }, 24f, Ui.NAVY))
            addView(Ui.body(context, "${GameRules.starsToNext(stars)} more to grow something new", Ui.MUTED))
        }, spaced(14))
    }

    private fun showBadges() {
        val earned = badges()
        col.addView(Ui.heading(this, "My badges"))
        if (earned.isEmpty()) col.addView(Ui.body(this, "Finish a level to win your first badge.", Ui.MUTED))
        for (b in earned) col.addView(label("${b.icon}  ${b.name}", 17f, Ui.NAVY))
    }

    private fun badges() = GameRules.badges(
        prefs.getInt("stars", 0), prefs.getInt("levels", 0), games.count { level(it) > 1 },
        prefs.getBoolean("perfect", false), prefs.getBoolean("keptTrying", false),
    )

    private fun tile(g: Game) = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        background = round(Color.parseColor(g.colour))
        setPadding(Ui.dp(context, 18), Ui.dp(context, 18), Ui.dp(context, 18), Ui.dp(context, 18))
        layoutParams = spaced(12)
        addView(label(g.icon, 36f, Color.WHITE))
        addView(LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(Ui.dp(context, 14), 0, 0, 0)
            addView(label(g.name, 20f, Color.WHITE))
            addView(label("${g.about} • Level ${level(g)}", 13f, Color.WHITE))
        })
        setOnClickListener { play(g) }
    }

    private fun level(g: Game) = prefs.getInt("level:${g.key}", 1)

    private fun play(g: Game, round: Int = 0, mistakes: Int = 0) {
        if (round >= g.rounds) { finishLevel(g, mistakes); return }
        if (round == 0) {
            words = GameRules.words(level(g), GameRules.ROUNDS)
            stories = GameRules.STORIES.shuffled().take(GameRules.ROUNDS)
        }
        page("${g.icon} ${g.name}")
        col.addView(Ui.body(this, if (g.rounds == 1) "Level ${level(g)}" else "Level ${level(g)}  •  ${round + 1} of ${g.rounds}", Ui.MUTED))
        when (g) {
            detective -> {
                val p = GameRules.pattern(level(g))
                question("What comes next?", p.shown.joinToString("  ") + "  ❓")
                answers(g, round, mistakes, p.options, p.answer)
            }
            market -> {
                val s = GameRules.sale(level(g))
                question("A customer buys ${s.item} for ${s.price} birr and gives you ${s.paid} birr.", "What is the change?")
                answers(g, round, mistakes, s.options.map { "$it birr" }, "${s.change} birr")
            }
            robot -> road(g, round, mistakes)
            twins -> matching(g)
            treasure -> spelling(g, round, mistakes)
            freeze -> signal(g, round, mistakes)
            else -> story(g, round, mistakes)
        }
    }

    private fun question(ask: String, big: String) {
        col.addView(Ui.body(this, ask, Ui.NAVY).apply { textSize = 18f; setPadding(0, Ui.dp(context, 18), 0, Ui.dp(context, 10)) })
        col.addView(label(big, 28f, Ui.NAVY).apply { setPadding(0, 0, 0, Ui.dp(context, 12)) })
    }

    private fun answers(g: Game, round: Int, mistakes: Int, options: List<String>, answer: String) {
        var wrong = mistakes
        var done = false
        val said = label("", 18f, Ui.NAVY)
        for (option in options) col.addView(Ui.button(this, option, Ui.Kind.QUIET) {
            if (done) return@button
            if (option == answer) {
                done = true
                said.text = "✅ Yes! Well done."
                later(900) { play(g, round + 1, wrong) }
            } else {
                wrong++
                said.text = "Not that one. Look again, you can do it! 💪"
            }
        }.apply { textSize = 22f })
        col.addView(said, spaced(12))
        col.addView(Ui.button(this, "Back to the garden", Ui.Kind.QUIET) { home() })
    }

    private fun road(g: Game, round: Int, mistakes: Int) {
        val road = GameRules.road(level(g))
        val moves = ArrayList<GameRules.Move>()
        var wrong = mistakes
        var running = false
        val cells = List(road.size * road.size) { label("", 30f, Ui.NAVY).apply { gravity = Gravity.CENTER } }
        fun draw(robotAt: Int) = cells.forEachIndexed { i, cell ->
            cell.text = when { i == robotAt -> "🤖"; i == road.goal -> "🚩"; i in road.rocks -> "🪨"; else -> "" }
        }
        col.addView(Ui.body(this, "Tap the arrows to plan the way to the flag, then press Go.", Ui.NAVY))
        for (y in 0 until road.size) col.addView(LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            for (x in 0 until road.size) addView(cells[y * road.size + x].apply { background = round(Color.parseColor("#E3EAF6")) },
                LinearLayout.LayoutParams(0, Ui.dp(context, 58), 1f).apply { setMargins(Ui.dp(context, 3), Ui.dp(context, 3), Ui.dp(context, 3), Ui.dp(context, 3)) })
        }, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        draw(road.start)
        val plan = label("Your plan:", 22f, Ui.NAVY)
        fun showPlan() { plan.text = "Your plan: " + moves.joinToString(" ") { it.arrow } }
        col.addView(plan, spaced(10))
        col.addView(LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            for (m in GameRules.Move.entries) addView(Ui.button(context, m.arrow, Ui.Kind.QUIET) {
                if (!running && moves.size < 16) { moves.add(m); showPlan() }
            }, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
        })
        val said = label("", 18f, Ui.NAVY)
        col.addView(Ui.button(this, "Go!") {
            if (running || moves.isEmpty()) return@button
            running = true
            said.text = ""
            val path = road.walk(moves)
            path.forEachIndexed { i, cell -> later(350L * i) { draw(cell) } }
            later(350L * path.size + 300) {
                if (path.last() == road.goal) {
                    said.text = "🎉 You made it!"
                    later(900) { play(g, round + 1, wrong) }
                } else {
                    wrong++
                    said.text = "Almost! Change your plan and try again. 💪"
                    running = false
                    draw(road.start)
                }
            }
        })
        col.addView(Ui.button(this, "Undo last move", Ui.Kind.QUIET) { if (!running) { moves.removeLastOrNull(); showPlan() } })
        col.addView(said, spaced(10))
        col.addView(Ui.button(this, "Back to the garden", Ui.Kind.QUIET) { home() })
    }

    private fun matching(g: Game) {
        val deck = GameRules.deck(level(g))
        col.addView(Ui.body(this, "Turn over two cards. Find all the twins.", Ui.NAVY))
        val open = ArrayList<Int>()
        val found = HashSet<Int>()
        var misses = 0
        val cards = ArrayList<TextView>()
        fun draw() = cards.forEachIndexed { i, card ->
            val face = i in open || i in found
            card.text = if (face) deck[i] else "❓"
            card.background = round(Color.parseColor(if (i in found) "#DFF3E0" else "#E3EAF6"))
        }
        deck.indices.forEach { i ->
            cards.add(label("", 32f, Ui.NAVY).apply {
                gravity = Gravity.CENTER
                setOnClickListener {
                    if (open.size == 2 || i in open || i in found) return@setOnClickListener
                    open.add(i)
                    draw()
                    if (open.size < 2) return@setOnClickListener
                    if (deck[open[0]] == deck[open[1]]) {
                        found.addAll(open)
                        open.clear()
                        draw()
                        if (found.size == deck.size) later(900) { finishLevel(g, GameRules.twinMistakes(misses, level(g))) }
                    } else {
                        misses++
                        later(900) { open.clear(); draw() }
                    }
                }
            })
        }
        for (row in cards.chunked(4)) col.addView(LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            for (card in row) addView(card, LinearLayout.LayoutParams(0, Ui.dp(context, 76), 1f).apply { setMargins(Ui.dp(context, 3), Ui.dp(context, 3), Ui.dp(context, 3), Ui.dp(context, 3)) })
            repeat(4 - row.size) { addView(TextView(context), LinearLayout.LayoutParams(0, 1, 1f)) }
        }, spaced(4))
        draw()
        col.addView(Ui.button(this, "Back to the garden", Ui.Kind.QUIET) { home() })
    }

    private fun spelling(g: Game, round: Int, mistakes: Int) {
        val word = words[round]
        var wrong = mistakes
        var typed = ""
        val letters = GameRules.scramble(word.text)
        val used = ArrayList<TextView>()
        question("Tap the letters to spell the word.", word.picture)
        val answer = label("", 34f, Ui.NAVY)
        fun show() { answer.text = typed.padEnd(word.text.length, '_').toList().joinToString(" ") }
        show()
        col.addView(answer)
        val said = label("", 18f, Ui.NAVY)
        fun clear() {
            typed = ""
            used.forEach { it.visibility = android.view.View.VISIBLE }
            used.clear()
            show()
        }
        for (row in letters.chunked(4)) col.addView(LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            for (letter in row) addView(label(letter.toString(), 28f, Color.WHITE).apply {
                gravity = Gravity.CENTER
                background = round(Color.parseColor(g.colour))
                setOnClickListener {
                    if (typed.length >= word.text.length) return@setOnClickListener
                    typed += letter
                    visibility = android.view.View.INVISIBLE
                    used.add(this)
                    show()
                    if (typed.length < word.text.length) return@setOnClickListener
                    if (typed == word.text) {
                        said.text = "✅ You found the treasure!"
                        later(900) { play(g, round + 1, wrong) }
                    } else {
                        wrong++
                        said.text = "Nearly! Try the letters again. 💪"
                        later(900) { clear() }
                    }
                }
            }, LinearLayout.LayoutParams(0, Ui.dp(context, 60), 1f).apply { setMargins(Ui.dp(context, 4), Ui.dp(context, 4), Ui.dp(context, 4), Ui.dp(context, 4)) })
        }, spaced(8))
        col.addView(said, spaced(10))
        col.addView(Ui.button(this, "Start this word again", Ui.Kind.QUIET) { if (typed.length < word.text.length) clear() })
        col.addView(Ui.button(this, "Back to the garden", Ui.Kind.QUIET) { home() })
    }

    private fun signal(g: Game, round: Int, mistakes: Int) {
        val go = GameRules.isGo()
        var tapped = false
        var over = false
        col.addView(Ui.body(this, "Tap when you see green. Do not touch on red!", Ui.NAVY))
        val light = label("…", 110f, Ui.NAVY).apply { gravity = Gravity.CENTER }
        val said = label("", 20f, Ui.NAVY).apply { gravity = Gravity.CENTER }
        fun answer(right: Boolean, words: String) {
            over = true
            said.text = words
            later(900) { play(g, round + 1, if (right) mistakes else mistakes + 1) }
        }
        var shown = false
        light.setOnClickListener {
            if (!shown || over || tapped) return@setOnClickListener
            tapped = true
            if (go) answer(true, "✅ Quick!") else answer(false, "Oops, that was red. 🙂")
        }
        col.addView(light, LinearLayout.LayoutParams(MATCH_PARENT, Ui.dp(this, 220)))
        col.addView(said)
        col.addView(Ui.button(this, "Back to the garden", Ui.Kind.QUIET) { home() })
        timed = true
        later(700) {
            shown = true
            light.text = if (go) "🟢" else "🔴"
            later(GameRules.signalMs(level(g))) {
                if (over) return@later
                if (go) answer(false, "Too slow this time. 💪") else answer(true, "✅ Great self-control!")
            }
        }
    }

    private fun story(g: Game, round: Int, mistakes: Int) {
        val story = stories[round]
        var wrong = mistakes
        var done = false
        col.addView(Ui.body(this, story.tale, Ui.NAVY).apply { textSize = 20f; setPadding(0, Ui.dp(context, 18), 0, Ui.dp(context, 8)) })
        col.addView(Ui.body(this, "What would you do?", Ui.MUTED))
        val said = label("", 17f, Ui.NAVY)
        val next = Ui.button(this, "Next") { play(g, round + 1, wrong) }.apply { visibility = android.view.View.GONE }
        for (option in (story.others + story.kind).shuffled()) col.addView(Ui.button(this, option, Ui.Kind.QUIET) {
            if (done) return@button
            if (option == story.kind) {
                done = true
                said.text = "💛 ${story.why}"
                next.visibility = android.view.View.VISIBLE
            } else {
                wrong++
                said.text = "Think about how everyone would feel. Try another one."
            }
        })
        col.addView(said, spaced(12))
        col.addView(next)
        col.addView(Ui.button(this, "Back to the garden", Ui.Kind.QUIET) { home() })
    }

    private fun finishLevel(g: Game, mistakes: Int) {
        val earned = GameRules.stars(mistakes)
        val before = badges().map { it.name }
        prefs.edit().putInt("stars", prefs.getInt("stars", 0) + earned).putInt("level:${g.key}", level(g) + 1)
            .putInt("levels", prefs.getInt("levels", 0) + 1)
            .putBoolean("perfect", mistakes == 0 || prefs.getBoolean("perfect", false))
            .putBoolean("keptTrying", mistakes >= 3 || prefs.getBoolean("keptTrying", false)).apply()
        page("Level complete! 🎉")
        col.addView(label("⭐".repeat(earned), 48f, Ui.NAVY))
        col.addView(Ui.body(this, if (mistakes == 0) "Perfect, not one mistake!" else "You did not give up. That is how brains grow!", Ui.NAVY).apply { textSize = 18f })
        for (b in badges().filter { it.name !in before }) col.addView(label("New badge: ${b.icon} ${b.name}", 20f, Ui.NAVY))
        showGarden()
        col.addView(Ui.button(this, "Next level") { if (whyResting() == null) play(g) else home() })
        col.addView(Ui.button(this, "Back to the garden", Ui.Kind.QUIET) { home() })
    }

    /** Runs only if the child is still on the same screen. */
    private fun later(ms: Long, action: () -> Unit) {
        val from = screen
        main.postDelayed({ if (screen == from && !isFinishing) action() }, ms)
    }

    private fun round(fill: Int) = GradientDrawable().apply { cornerRadius = Ui.dp(this@GamesActivity, 18).toFloat(); setColor(fill) }

    private fun spaced(top: Int) = LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = Ui.dp(this@GamesActivity, top) }

    private fun label(t: String, size: Float, colour: Int) = TextView(this).apply { text = t; textSize = size; setTextColor(colour) }
}
