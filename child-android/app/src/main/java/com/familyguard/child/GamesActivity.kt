package com.familyguard.child

import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.text.InputType
import android.view.Gravity
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.time.ZoneId
import kotlin.concurrent.thread

/**
 * Brain Garden: small games that work offline. FamilyGuard itself is never blocked, so the games keep their own rules:
 * the daily minutes the parent chose, resting whenever their rules would block a game, and off when they switch games off.
 */
class GamesActivity : Activity() {
    internal lateinit var col: LinearLayout
    private val main = Handler(Looper.getMainLooper())
    private val prefs by lazy { getSharedPreferences("brain_garden", Context.MODE_PRIVATE) }
    private var tickedAt = 0L
    /** Before a parent connects this phone only the games kept on it are offered: the others live on the family's server. */
    private val connected by lazy { Store.isPaired(this) }
    private val vaultLock = Any()
    private var resting = false
    /** Changes with every new screen, so a delayed step from an old one does nothing. */
    internal var screen = 0
        private set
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
    // Preparatory challenge: thirty levels each, and a level is passed only with few mistakes.
    private val mathMaster = Game("math", "📐", "Math Master", "Algebra, logs, series, derivatives", "#283593", ChallengeRules.ROUNDS)
    private val logic = Game("series", "🧠", "Logic Series", "Find the hidden rule", "#4527A0", ChallengeRules.ROUNDS)
    private val physics = Game("physics", "⚡", "Physics Lab", "Motion, energy and circuits", "#00695C", ChallengeRules.ROUNDS)
    private val elements = Game("elements", "⚗️", "Element Lab", "Symbols, atoms and ions", "#AD1457", ChallengeRules.ROUNDS)
    private val scholar = Game("scholar", "🎓", "Word Scholar", "English for entrance exams", "#37474F", ChallengeRules.ROUNDS)
    private val breaker = Game("code", "🔐", "Code Breaker", "Crack the secret number", "#4E342E", 1)
    private val dotTrails = Game("dots", "✨", "Dot Trails", "Join the glowing pairs", "#3B1C78", 1)
    private val challenges by lazy { listOf(mathMaster, logic, physics, elements, scholar, breaker) }
    private val games by lazy { listOf(detective, robot, market, twins, treasure, freeze, kind) }
    /** Picked once for a whole level, so nothing repeats inside it. */
    private var words = emptyList<GameRules.Word>()
    private var stories = emptyList<GameRules.Story>()

    // Games from the admin's approved questions: fetched when online, kept for playing offline.
    private val bankFile by lazy { File(filesDir, "game-questions.json") }
    private var bank = emptyList<BookQuizRules.Item>()
    private var bankNote: String? = null
    private var picked = emptyList<BookQuizRules.Item>()
    private var clues = emptyList<BookQuizRules.Clue>()
    private var pickedClues = emptyList<BookQuizRules.Clue>()
    private var atHome = false
    private fun bookGame(subject: String) = Game("book:$subject", "📚", "${BookQuizRules.title(subject)} Quest", "Questions from your class library", "#1565C0", ChallengeRules.ROUNDS)
    private fun findGame(subject: String) = Game("find:$subject", "🔍", "${BookQuizRules.title(subject)} Detective", "Find the missing word in your books and videos", "#AD1457", ChallengeRules.ROUNDS)
    private val books get() = BookQuizRules.subjects(bank).map(::bookGame) + BookQuizRules.clueSubjects(clues).map(::findGame)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        col = Ui.column(this)
        setContentView(ScrollView(this).apply { addView(col); Ui.applyInsets(this) })
        if (connected) bank = runCatching { parseBank(JSONObject(bankFile.readText())) }.getOrDefault(emptyList())
        home()
        if (connected) {
            fetchBank()
            invited()
        }
    }

    /** Opened from an invitation link: the child is asked first, and the parent's rules still come before the game. */
    private fun invited() {
        val code = RoomLink.code(intent?.dataString) ?: return
        if (whyResting() != null) return
        AlertDialog.Builder(this).setTitle("Join your friend's game?").setMessage("Room $code")
            .setNegativeButton("Not now", null).setPositiveButton("Join") { _, _ -> join(code) }.show()
    }

    private fun fetchBank() {
        thread {
            val result = runCatching { Api.obj(this, "GET", "/device/learn/game-questions") }
            val data = result.getOrNull()
            val refused = (result.exceptionOrNull() as? ApiException)?.takeIf { it.status == 402 || it.status == 409 }
            runOnUiThread {
                if (data != null) {
                    bank = parseBank(data)
                    bankNote = if (data.isNull("grade")) "Choose your grade in Learn to get games from your class library." else null
                    runCatching { bankFile.writeText(data.toString()) }
                } else if (refused != null) {
                    // Learn is switched off or needs membership: the saved questions are not used either
                    bank = emptyList()
                    clues = emptyList()
                    bankFile.delete()
                    bankNote = runCatching { JSONObject(refused.body).getString("message") }.getOrNull()
                }
                if (atHome && !isFinishing) home()
            }
        }
    }

    private fun parseBank(data: JSONObject): List<BookQuizRules.Item> {
        val p = data.optJSONArray("passages")
        clues = BookQuizRules.clues((0 until (p?.length() ?: 0)).map { p!!.getJSONObject(it) }.map {
            val page = if (it.isNull("page")) "" else ", page ${it.getString("page")}"
            BookQuizRules.Passage(it.getString("subject"), it.getString("topic"), it.getString("source") + page, it.getString("text"))
        })
        val a = data.getJSONArray("questions")
        return (0 until a.length()).map { a.getJSONObject(it) }.map { q ->
            val o = q.getJSONArray("options")
            BookQuizRules.Item(q.getString("subject"), q.getString("topic"), q.getString("difficulty"), q.getString("text"),
                (0 until o.length()).map(o::getString), q.getInt("answerIndex"), q.optString("explanation"))
        }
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

    internal fun page(title: String) {
        screen++
        atHome = false
        resting = false
        timed = false
        col.removeAllViews()
        col.addView(Ui.title(this, title))
    }

    internal fun home() {
        whyResting()?.let { rest(it); return }
        page("Brain Garden 🌼")
        val left = ((dailyMs() - playedToday()) / 60_000).coerceAtLeast(1)
        col.addView(Ui.body(this, "Play, earn stars and grow your garden. $left minutes left today.", Ui.MUTED))
        col.addView(tile(dotTrails).apply {
            background = Ui.press(GradientDrawable(GradientDrawable.Orientation.TL_BR, intArrayOf(Color.parseColor("#15104A"), Color.parseColor("#7B2FF7"), Color.parseColor("#FF5C7A")))
                .apply { cornerRadius = Ui.dp(context, 24).toFloat() })
            setPadding(Ui.dp(context, 18), Ui.dp(context, 26), Ui.dp(context, 18), Ui.dp(context, 26))
        })
        if (connected) {
            col.addView(summitTile(), spaced(14))
            col.addView(vaultTile(), spaced(12))
            col.addView(Ui.button(this, "🤝 Play with friends") { friendArena() })
        } else col.addView(Ui.body(this, "Connect to your parent to race friends, open MindVault and play games from your class library.", Ui.MUTED))
        showGarden()
        for (g in games) col.addView(tile(g))
        col.addView(Ui.heading(this, "Challenge for preparatory students"))
        col.addView(Ui.body(this, "${ChallengeRules.LEVELS} levels each. Pass a level with no more than ${ChallengeRules.ALLOWED_MISTAKES} mistakes to open the next.", Ui.MUTED))
        for (g in challenges) col.addView(tile(g))
        if (connected) {
            col.addView(Ui.heading(this, "From your class library"))
            val library = books
            for (g in library) col.addView(tile(g))
            if (library.isEmpty()) col.addView(Ui.body(this, bankNote ?: "Games appear here when your teachers approve enough questions for your grade.", Ui.MUTED))
        }
        atHome = true
        showBadges()
        col.addView(Ui.button(this, "Close", Ui.Kind.QUIET) { finish() })
    }

    // ----- MindVault: puzzles made and checked by the server -----

    private fun vaultTile() = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        background = GradientDrawable(GradientDrawable.Orientation.TL_BR, intArrayOf(Color.parseColor("#4A148C"), Color.parseColor("#00838F"))).apply { cornerRadius = Ui.dp(context, 22).toFloat() }
        setPadding(Ui.dp(context, 20), Ui.dp(context, 22), Ui.dp(context, 20), Ui.dp(context, 22))
        addView(label("🔐 MindVault", 26f, Color.WHITE))
        addView(label("Light every lamp to open the vault. Fewer moves, more stars.", 14f, Color.WHITE))
        setOnClickListener { vault() }
    }

    private fun vault() {
        page("🔐 MindVault")
        val from = screen
        col.addView(Ui.body(this, "Opening the vault…", Ui.MUTED))
        thread {
            val result = runCatching {
                sendVault()
                Api.obj(this, "GET", "/device/vault")
            }
            runOnUiThread { if (screen == from && !isFinishing) result.fold(::showVault) { vaultProblem(it) } }
        }
    }

    private fun showVault(data: JSONObject) {
        page("🔐 MindVault")
        val level = data.getInt("level")
        col.addView(label("🧠 ${data.getInt("xp")} BrainXP", 22f, Ui.NAVY), spaced(10))
        col.addView(Ui.body(this, "Level $level of ${data.getInt("levels")}. Three stars: the fewest moves, and quickly.", Ui.MUTED))
        col.addView(Ui.button(this, "Play level $level") { startRun(level) })
        if (level > 1) col.addView(Ui.button(this, "Play level ${level - 1} again", Ui.Kind.QUIET) { startRun(level - 1) })
        col.addView(Ui.button(this, "Back to the garden", Ui.Kind.QUIET) { home() })
    }

    private fun vaultProblem(e: Throwable) {
        page("🔐 MindVault")
        val said = (e as? ApiException)?.let { runCatching { JSONObject(it.body).getString("message") }.getOrNull() }
        col.addView(Ui.body(this, said ?: "BrainXP needs the internet. You can still practise on puzzles you have opened before.", Ui.NAVY))
        col.addView(Ui.button(this, "Try again") { vault() })
        val saved = savedPuzzles()
        if (said == null && saved.isNotEmpty()) col.addView(Ui.button(this, "Practise without internet", Ui.Kind.QUIET) { puzzle(saved.random(), null) })
        col.addView(Ui.button(this, "Back to the garden", Ui.Kind.QUIET) { home() })
    }

    private fun savedPuzzles() = prefs.getString("vaultSaved", null)?.split("\n")?.map(::JSONObject) ?: emptyList()

    private fun startRun(level: Int) {
        page("🔐 MindVault")
        val from = screen
        col.addView(Ui.body(this, "Making your puzzle…", Ui.MUTED))
        thread {
            val result = runCatching { Api.obj(this, "POST", "/device/vault/runs", JSONObject().put("level", level)) }
            runOnUiThread {
                if (screen != from || isFinishing) return@runOnUiThread
                result.fold({
                    val p = it.getJSONObject("puzzle")
                    prefs.edit().putString("vaultSaved", (savedPuzzles() + p).takeLast(20).joinToString("\n")).apply()
                    puzzle(p, it.getString("runId"))
                }) { vaultProblem(it) }
            }
        }
    }

    /** The game loop: each press changes the lamps at once and is remembered with its time, for the server to check. */
    private fun puzzle(p: JSONObject, runId: String?) {
        val wiring = p.getJSONArray("switches").let { a -> (0 until a.length()).map { i -> a.getJSONArray(i).let { s -> (0 until s.length()).map(s::getInt) } } }
        val start = p.getJSONArray("lit").let { a -> (0 until a.length()).map(a::getBoolean) }
        val game = VaultRules.Game(wiring, start)
        val shownAt = SystemClock.elapsedRealtime()
        page("Level ${p.getInt("level")}${if (runId == null) " · practice" else ""}")
        col.addView(Ui.body(this, "Each switch changes some lamps. Light them all. Best: ${p.getInt("par")} moves.", Ui.NAVY))
        val lamps = start.indices.map { label("", 26f, Ui.NAVY).apply { gravity = Gravity.CENTER } }
        col.addView(LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            for (lamp in lamps) addView(lamp, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
        }, spaced(14))
        val said = label("", 18f, Ui.NAVY)
        fun draw() = lamps.forEachIndexed { i, lamp -> lamp.text = "${if (game.lit[i]) "💡" else "⚫"}\n${i + 1}" }
        draw()
        wiring.forEachIndexed { i, flips ->
            col.addView(Ui.button(this, "Switch ${'A' + i}  →  lamps ${flips.joinToString(", ") { "${it + 1}" }}", Ui.Kind.QUIET) {
                if (!game.press(i, SystemClock.elapsedRealtime() - shownAt)) return@button
                draw()
                said.text = "Moves: ${game.moves.size}"
                if (game.open) finishRun(runId, game)
            })
        }
        col.addView(said, spaced(10))
        col.addView(Ui.button(this, "Back to MindVault", Ui.Kind.QUIET) { vault() })
    }

    private fun finishRun(runId: String?, game: VaultRules.Game) {
        if (runId == null) {
            page("Vault open! 🎉")
            col.addView(Ui.body(this, "Solved in ${game.moves.size} moves. Practice gives no BrainXP.", Ui.NAVY))
            col.addView(Ui.button(this, "Back to MindVault") { vault() })
            return
        }
        val moves = JSONArray(game.moves.map { JSONObject().put("s", it.switch).put("t", it.at) })
        // kept on the phone until the server has it
        prefs.edit().putString("vaultDone", JSONObject().put("runId", runId).put("moves", moves).toString()).apply()
        page("Vault open! 🎉")
        val from = screen
        col.addView(Ui.body(this, "Checking your moves…", Ui.MUTED))
        thread {
            val result = runCatching { sendVault() }
            runOnUiThread {
                if (screen != from || isFinishing) return@runOnUiThread
                result.fold({ showResult(it) }) { vaultProblem(it) }
            }
        }
    }

    /** Sends a finished puzzle, if one is waiting. Null when there was nothing to send or it no longer counts. */
    private fun sendVault(): JSONObject? = synchronized(vaultLock) {
        val done = prefs.getString("vaultDone", null)?.let(::JSONObject) ?: return null
        val result = try {
            Api.obj(this, "POST", "/device/vault/runs/${done.getString("runId")}/submit", JSONObject().put("moves", done.getJSONArray("moves")))
        } catch (e: ApiException) {
            if (e.status !in listOf(400, 404, 409)) throw e // refused, gone or already counted: let it go
            null
        }
        prefs.edit().remove("vaultDone").apply()
        result
    }

    private fun showResult(data: JSONObject?) {
        if (data == null || !data.getBoolean("solved")) {
            page("Not counted")
            col.addView(Ui.body(this, "The vault could not check that game. Try a new puzzle.", Ui.NAVY))
        } else {
            val stars = data.getInt("stars")
            page("Vault open! 🎉")
            col.addView(label("⭐".repeat(stars), 48f, Ui.NAVY))
            col.addView(Ui.body(this, "+${data.getInt("newXp")} BrainXP. You have ${data.getInt("xp")}.", Ui.NAVY).apply { textSize = 18f })
        }
        col.addView(Ui.button(this, "Continue") { vault() })
    }

    // ----- Summit Race: the daily climb against friends -----

    private fun summitTile() = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        background = GradientDrawable(GradientDrawable.Orientation.TL_BR, intArrayOf(Color.parseColor("#283593"), Color.parseColor("#EF6C00"))).apply { cornerRadius = Ui.dp(context, 22).toFloat() }
        setPadding(Ui.dp(context, 20), Ui.dp(context, 22), Ui.dp(context, 20), Ui.dp(context, 22))
        addView(label("🏔️ Summit Race", 26f, Color.WHITE))
        addView(label("Race your friends up Ras Dashen. One climb a day.", 14f, Color.WHITE))
        setOnClickListener { summit() }
    }

    internal fun summit() {
        page("🏔️ Summit Race")
        val from = screen
        col.addView(Ui.body(this, "Looking up the mountain…", Ui.MUTED))
        thread {
            val result = runCatching {
                sendClimb()
                Api.obj(this, "GET", "/device/arena")
            }
            runOnUiThread { if (screen == from && !isFinishing) result.fold(::showSummit) { summitProblem(it) } }
        }
    }

    private fun summitProblem(e: Throwable) {
        page("🏔️ Summit Race")
        val said = (e as? ApiException)?.let { runCatching { JSONObject(it.body).getString("message") }.getOrNull() }
        col.addView(Ui.body(this, said ?: "The race needs the internet. Check your connection and try again.", Ui.NAVY))
        col.addView(Ui.button(this, "Try again") { summit() })
        col.addView(Ui.button(this, "Back to the garden", Ui.Kind.QUIET) { home() })
    }

    /** A finished climb is kept on the phone until the server has it. */
    private fun sendClimb() {
        val (day, correct, seconds) = prefs.getString("climbDone", null)?.split(",") ?: return
        try {
            Api.obj(this, "POST", "/device/arena/score", JSONObject().put("day", day).put("correct", correct.toInt()).put("seconds", seconds.toInt()))
        } catch (e: ApiException) {
            if (e.status != 400) throw e // too old to count: let it go
        }
        prefs.edit().remove("climbDone").apply()
    }

    private fun showSummit(data: JSONObject) {
        page("🏔️ Summit Race")
        val board = data.getJSONArray("board").let { a -> (0 until a.length()).map(a::getJSONObject) }
        val climbers = board.map { MountainView.Climber(it.getString("name"), it.getInt("metres"), it.getBoolean("me")) }
        col.addView(MountainView(this, climbers), LinearLayout.LayoutParams(MATCH_PARENT, Ui.dp(this, 300)))
        val day = data.getString("day")
        if (data.getBoolean("playedToday")) col.addView(label("✅ You climbed today. Come back tomorrow!", 17f, Ui.NAVY), spaced(12))
        else col.addView(Ui.button(this, "Climb today 🧗") { climb(day, data.getInt("questions")) })

        col.addView(Ui.heading(this, "This week"))
        climbers.forEachIndexed { i, c ->
            val place = listOf("🥇", "🥈", "🥉").getOrElse(i) { "${i + 1}." }
            val top = if (c.metres >= MountainView.SUMMIT) "  🚩 summit!" else ""
            col.addView(label("$place  ${c.name}${if (c.me) " (you)" else ""}: ${c.metres} m$top", 18f, Ui.NAVY))
        }

        col.addView(Ui.heading(this, "Friends"))
        col.addView(Ui.body(this, "Your friend code is ${data.getString("code")}. Give it only to friends you know in real life.", Ui.NAVY))
        val friends = data.getJSONArray("friends")
        for (i in 0 until friends.length()) {
            val f = friends.getJSONObject(i)
            val state = when {
                f.getBoolean("accepted") -> "racing with you"
                f.getBoolean("waitingForMyParent") -> "ask your parent to say yes"
                else -> "waiting for their parent"
            }
            col.addView(Ui.button(this, "${f.getString("name")}: $state  ✕", Ui.Kind.QUIET) {
                AlertDialog.Builder(this).setTitle("Remove ${f.getString("name")}?").setNegativeButton("Cancel", null)
                    .setPositiveButton("Remove") { _, _ -> change { Api.call(this, "DELETE", "/device/arena/friends/${f.getString("id")}") } }.show()
            })
        }
        col.addView(Ui.button(this, "Add a friend") {
            val input = EditText(this).apply { hint = "Your friend's code"; inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS }
            AlertDialog.Builder(this).setTitle("Add a friend").setView(input).setNegativeButton("Cancel", null)
                .setPositiveButton("Ask") { _, _ ->
                    val code = input.text.toString().trim()
                    if (code.length == 8) change { Api.call(this, "POST", "/device/arena/friends", JSONObject().put("code", code)) }
                    else Toast.makeText(this, "A friend code has 8 letters and numbers.", Toast.LENGTH_LONG).show()
                }.show()
        })
        col.addView(Ui.button(this, "Back to the garden", Ui.Kind.QUIET) { home() })
    }

    private fun change(action: () -> Unit) {
        thread {
            val error = runCatching(action).exceptionOrNull()
            runOnUiThread {
                if (error != null) Toast.makeText(this, (error as? ApiException)?.let { runCatching { JSONObject(it.body).getString("message") }.getOrNull() } ?: "Could not do that. Check the internet.", Toast.LENGTH_LONG).show()
                if (!isFinishing) summit()
            }
        }
    }

    /** Progress is saved after every answer, so leaving in the middle cannot be used to start over. */
    private fun climb(day: String, count: Int) {
        val saved = prefs.getString("climb", null)?.split(",")?.takeIf { it[0] == day }
        val round = saved?.get(1)?.toInt() ?: 0
        val correct = saved?.get(2)?.toInt() ?: 0
        val started = saved?.get(3)?.toLong() ?: now()
        if (saved == null) prefs.edit().putString("climb", "$day,0,0,$started").apply()
        if (round >= count) {
            val seconds = ((now() - started) / 1000).coerceIn(0, 86_400)
            prefs.edit().putString("climbDone", "$day,$correct,$seconds").apply()
            summit()
            return
        }
        val q = ClimbRules.questions(day, count)[round]
        page("🧗 Step ${round + 1} of $count")
        col.addView(Ui.body(this, "⭐ $correct right so far. Right answers take you higher; quick ones higher still.", Ui.MUTED))
        question(q.ask, q.big)
        var done = false
        val said = label("", 17f, Ui.NAVY)
        val next = Ui.button(this, if (round + 1 < count) "Keep climbing" else "See the mountain") { climb(day, count) }.apply { visibility = android.view.View.GONE }
        for (option in q.options) col.addView(Ui.button(this, option, Ui.Kind.QUIET) {
            if (done) return@button
            done = true
            val right = option == q.answer
            prefs.edit().putString("climb", "$day,${round + 1},${correct + if (right) 1 else 0},$started").apply()
            said.text = if (right) "✅ Up you go!\n${q.why}" else "❌ The answer is ${q.answer}.\n${q.why}"
            next.visibility = android.view.View.VISIBLE
        }.apply { textSize = 20f })
        col.addView(said, spaced(12))
        col.addView(next)
        col.addView(Ui.button(this, "Back to the garden", Ui.Kind.QUIET) { home() })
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
        prefs.getInt("stars", 0), prefs.getInt("levels", 0), (games + challenges + dotTrails).count { level(it) > 1 },
        prefs.getBoolean("perfect", false), prefs.getBoolean("keptTrying", false),
    )

    private fun tile(g: Game) = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        val base = Color.parseColor(g.colour)
        background = Ui.press(Ui.gradient(context, base, Ui.lighter(base)))
        elevation = Ui.dp(context, 3).toFloat()
        setPadding(Ui.dp(context, 16), Ui.dp(context, 16), Ui.dp(context, 16), Ui.dp(context, 16))
        layoutParams = spaced(12)
        addView(label(g.icon, 30f, Color.WHITE).apply {
            gravity = Gravity.CENTER
            background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(Color.parseColor("#33FFFFFF")) }
        }, LinearLayout.LayoutParams(Ui.dp(context, 58), Ui.dp(context, 58)))
        addView(LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(Ui.dp(context, 14), 0, 0, 0)
            addView(label(g.name, 20f, Color.WHITE))
            addView(label("${g.about} • Level ${level(g)}${if (hard(g)) " of ${ChallengeRules.LEVELS}" else ""}", 13f, Color.WHITE))
        })
        setOnClickListener { play(g) }
    }

    /** The harder games: a level must be passed, and there are [ChallengeRules.LEVELS] of them. */
    private fun hard(g: Game) = g in challenges || g.key.startsWith("book:") || g.key.startsWith("find:")

    private fun level(g: Game) = prefs.getInt("level:${g.key}", 1)

    private fun play(g: Game, round: Int = 0, mistakes: Int = 0) {
        if (round >= g.rounds) { finishLevel(g, mistakes); return }
        if (round == 0) {
            words = GameRules.words(level(g), GameRules.ROUNDS)
            stories = GameRules.STORIES.shuffled().take(GameRules.ROUNDS)
            if (g.key.startsWith("find:")) pickedClues = clues.filter { it.subject == g.key.removePrefix("find:") }.shuffled().take(g.rounds)
            if (g.key.startsWith("book:")) picked = BookQuizRules.pick(bank, g.key.removePrefix("book:"), level(g))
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
            dotTrails -> trails(g)
            treasure -> spelling(g, round, mistakes)
            freeze -> signal(g, round, mistakes)
            mathMaster -> challenge(g, round, mistakes, ChallengeRules.math(level(g)))
            logic -> challenge(g, round, mistakes, ChallengeRules.series(level(g)))
            physics -> challenge(g, round, mistakes, ChallengeRules.physics(level(g)))
            elements -> challenge(g, round, mistakes, ChallengeRules.element(level(g)))
            scholar -> challenge(g, round, mistakes, ChallengeRules.word(level(g)))
            breaker -> codeBreaker(g)
            else -> if (g.key.startsWith("find:")) {
                val clue = pickedClues.getOrNull(round)
                if (clue == null) home() else challenge(g, round, mistakes, BookQuizRules.question(clue, clues, level(g)))
            } else if (g.key.startsWith("book:")) {
                val item = picked.getOrNull(round)
                if (item == null) home() else challenge(g, round, mistakes, BookQuizRules.question(item))
            } else story(g, round, mistakes)
        }
    }

    private fun question(ask: String, big: String) {
        col.addView(Ui.body(this, ask, Ui.NAVY).apply { textSize = 18f; setPadding(0, Ui.dp(context, 18), 0, Ui.dp(context, 10)) })
        col.addView(label(big, if (big.length > 60) 20f else 28f, Ui.NAVY).apply { setPadding(0, 0, 0, Ui.dp(context, 12)) })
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

    private fun trails(g: Game) {
        val board = DotRules.Board(DotRules.level(level(g)))
        val pairs = board.level.dots.size
        col.addView(Ui.body(this, "Drag from a dot to its twin. Trails must not cross. Fill every square for 3 stars.", Ui.NAVY))
        val progress = label("", 17f, Ui.NAVY)
        fun show() {
            val full = board.trails.sumOf { it.size } * 100 / (board.level.size * board.level.size)
            progress.text = "Pairs ${board.trails.indices.count(board::joined)} of $pairs   •   Board $full%"
        }
        show()
        col.addView(progress, spaced(10))
        val from = screen
        // the celebration must not end on a screen the child has already left
        val view = DotBoardView(this, board, ::show) { if (screen == from) finishLevel(g, if (board.filled) 0 else 2) }
        col.addView(view, spaced(8))
        col.addView(Ui.button(this, "Start again", Ui.Kind.QUIET) { if (!board.solved) { board.clear(); show(); view.invalidate() } })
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

    /** One try for each question: the right answer and the reason are shown, then the child moves on when ready. */
    private fun challenge(g: Game, round: Int, mistakes: Int, q: ChallengeRules.Question) {
        var done = false
        var wrong = mistakes
        question(q.ask, q.big)
        val said = label("", 17f, Ui.NAVY)
        val next = Ui.button(this, "Next") { play(g, round + 1, wrong) }.apply { visibility = android.view.View.GONE }
        for (option in q.options) col.addView(Ui.button(this, option, Ui.Kind.QUIET) {
            if (done) return@button
            done = true
            if (option == q.answer) said.text = "✅ Correct.\n${q.why}"
            else { wrong++; said.text = "❌ The answer is ${q.answer}.\n${q.why}" }
            next.visibility = android.view.View.VISIBLE
        }.apply { textSize = 20f })
        col.addView(said, spaced(12))
        col.addView(next)
        col.addView(Ui.button(this, "Back to the garden", Ui.Kind.QUIET) { home() })
    }

    private fun codeBreaker(g: Game) {
        val level = level(g)
        val secret = ChallengeRules.code(level)
        val tries = ChallengeRules.codeTries(level)
        var typed = ""
        var used = 0
        var over = false
        col.addView(Ui.body(this, "Find the ${secret.length} digit code. All its digits are different. ● means a right digit in the right place, ○ a right digit in the wrong place.", Ui.NAVY))
        val history = label("", 20f, Ui.NAVY)
        val entry = label("", 34f, Ui.NAVY)
        val said = label("$tries tries", 17f, Ui.NAVY)
        fun show() { entry.text = typed.padEnd(secret.length, '_').toList().joinToString(" ") }
        show()
        col.addView(history, spaced(8))
        col.addView(entry, spaced(8))
        for (row in (0..9).chunked(5)) col.addView(LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            for (digit in row) addView(Ui.button(context, "$digit", Ui.Kind.QUIET) {
                if (!over && typed.length < secret.length && digit.digitToChar() !in typed) { typed += digit; show() }
            }, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
        })
        col.addView(Ui.button(this, "Check") {
            if (over || typed.length < secret.length) return@button
            used++
            val (placed, elsewhere) = ChallengeRules.hint(secret, typed)
            history.append("${typed.toList().joinToString(" ")}    ${"●".repeat(placed)}${"○".repeat(elsewhere)}\n")
            if (placed == secret.length) {
                over = true
                said.text = "🎉 Cracked it in $used!"
                later(1200) { finishLevel(g, ChallengeRules.codeMistakes(used, level)) }
            } else if (used >= tries) {
                over = true
                said.text = "Out of tries. The code was $secret."
                later(2500) { finishLevel(g, tries) }
            } else said.text = "${tries - used} tries left"
            typed = ""
            show()
        })
        col.addView(Ui.button(this, "Clear", Ui.Kind.QUIET) { typed = ""; show() })
        col.addView(said, spaced(10))
        col.addView(Ui.button(this, "Back to the garden", Ui.Kind.QUIET) { home() })
    }

    private fun finishLevel(g: Game, mistakes: Int) {
        val challenge = hard(g)
        if (challenge && !ChallengeRules.passed(mistakes)) {
            page("Not yet 💪")
            col.addView(Ui.body(this, "Level ${level(g)} needs no more than ${ChallengeRules.ALLOWED_MISTAKES} mistakes. Look at the reasons and try it again.", Ui.NAVY).apply { textSize = 18f })
            col.addView(Ui.button(this, "Try level ${level(g)} again") { if (whyResting() == null) play(g) else home() })
            col.addView(Ui.button(this, "Back to the garden", Ui.Kind.QUIET) { home() })
            return
        }
        val earned = GameRules.stars(mistakes)
        val before = badges().map { it.name }
        prefs.edit().putInt("stars", prefs.getInt("stars", 0) + earned).putInt("level:${g.key}", if (challenge) minOf(level(g) + 1, ChallengeRules.LEVELS) else level(g) + 1)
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
    internal fun later(ms: Long, action: () -> Unit) {
        val from = screen
        main.postDelayed({ if (screen == from && !isFinishing) action() }, ms)
    }

    private fun round(fill: Int) = GradientDrawable().apply { cornerRadius = Ui.dp(this@GamesActivity, 18).toFloat(); setColor(fill) }

    internal fun spaced(top: Int) = LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = Ui.dp(this@GamesActivity, top) }

    internal fun label(t: String, size: Float, colour: Int) = TextView(this).apply { text = t; textSize = size; setTextColor(colour) }
}
