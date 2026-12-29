package com.familyguard.child

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.widget.ArrayAdapter
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Spinner
import android.widget.TextView
import android.widget.Toast
import org.json.JSONObject
import kotlin.concurrent.thread

/** What the child sees: exactly what is shared, what is enforced, and the state of every permission. */
class MainActivity : Activity() {
    private lateinit var status: TextView
    private lateinit var greeting: TextView
    private lateinit var headline: TextView
    private lateinit var permsHeader: TextView
    private lateinit var privacyBody: LinearLayout
    private var missing = 0
    private lateinit var allowBox: LinearLayout
    private lateinit var perms: LinearLayout
    private lateinit var cameraBox: LinearLayout
    private lateinit var callsBox: LinearLayout
    private lateinit var removePinButton: android.widget.Button
    private lateinit var quizButton: android.widget.Button
    private lateinit var contactButton: android.widget.Button
    private lateinit var usage: TextView
    private lateinit var rules: TextView
    companion object { const val EXTRA_ASK_SUPPORT = "askSupport"; const val EXTRA_QUIZ = "quiz" }

    private lateinit var log: TextView
    private var welcome = false

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        if (!Store.isPaired(this)) { showWelcome(); return }
        requestPermissions(arrayOf(android.Manifest.permission.POST_NOTIFICATIONS), 1)
        val col = Ui.column(this)

        // A header that answers "is it working?" at a glance; the full details sit under "About this phone".
        val hero = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = Ui.gradient(context, Color.parseColor("#2A1E78"), Color.parseColor("#7A45E8"), 28)
            elevation = Ui.dp(context, 6).toFloat()
            setPadding(Ui.dp(context, 24), Ui.dp(context, 26), Ui.dp(context, 24), Ui.dp(context, 26))
        }
        hero.addView(Ui.body(this, "FamilyGuard", Color.parseColor("#D9CCFF")))
        greeting = Ui.title(this, "").apply { setTextColor(Color.WHITE); textSize = 26f }
        hero.addView(greeting)
        headline = Ui.body(this, "", Color.WHITE)
        hero.addView(headline)
        col.addView(hero, spaced(0))

        allowBox = Ui.card(this)
        col.addView(allowBox, spaced(12))

        permsHeader = sectionHeader("Permissions")
        col.addView(permsHeader)
        perms = Ui.card(this)
        col.addView(perms)

        // The things a child uses, as big buttons. Learn is always shown; lessons open once a parent has turned them on.
        val learn = tile("📚", "Learn", "#4338CA") { openLearn() }
        val games = tile("🌼", "Brain Garden", "#047857") { startActivity(Intent(this, GamesActivity::class.java)) }
        col.addView(row(learn, games), spaced(14))
        col.addView(row(
            tile("📝", "Exit Exam", "#8B21A8") { openLearn(ExamActivity::class.java) },
            tile("💬", "Family Chat", "#C2560C") { startActivity(Intent(this, ChatActivity::class.java)) },
        ), spaced(10))
        col.addView(row(
            tile("📇", "My contacts", "#0369A1") { startActivity(Intent(this, ContactsActivity::class.java)) },
            tile("⏳", "Ask for more time", "#BE185D") { askForTime() },
        ), spaced(10))
        quizButton = Ui.button(this, "Answer questions for extra time") { startQuiz() }
        col.addView(quizButton)
        contactButton = Ui.button(this, "Please add this number", Ui.Kind.QUIET) { askContact() }
        col.addView(contactButton)
        col.addView(Ui.button(this, "SOS: I need help", Ui.Kind.DANGER) { askSos() })

        rules = Ui.body(this, "")
        section(col, "Rules from your parent", open = true).addView(rules)
        usage = Ui.body(this, "")
        section(col, "Your parent can see this (today)").addView(usage)

        val privacy = section(col, "Camera and calls")
        privacyBody = privacy
        cameraBox = Ui.card(this)
        privacy.addView(cameraBox)
        callsBox = Ui.card(this)
        privacy.addView(callsBox, spaced(10))

        val help = section(col, "Help and settings")
        help.addView(Ui.button(this, "Sync now", Ui.Kind.QUIET) { syncNow() })
        help.addView(Ui.button(this, "Ask support for a break", Ui.Kind.QUIET) { askSupport() })
        help.addView(Ui.button(this, "Tell FamilyGuard about a problem", Ui.Kind.QUIET) { askComplaint() })
        help.addView(Ui.button(this, "My messages to FamilyGuard", Ui.Kind.QUIET) { showComplaints() })
        help.addView(Ui.button(this, "Ask my parent to allow removing FamilyGuard", Ui.Kind.QUIET) { askRemoval() })
        removePinButton = Ui.button(this, "Remove FamilyGuard with my parent's password", Ui.Kind.QUIET) { removeWithPin() }
        help.addView(removePinButton)

        status = Ui.body(this, "")
        section(col, "About this phone").addView(status)
        log = Ui.body(this, "", Ui.MUTED)
        section(col, "Activity log").addView(log)
        setContentView(ScrollView(this).apply { addView(col); Ui.applyInsets(this) })
    }

    /**
     * Before a parent connects this phone: the child sees what is inside. Nothing is collected or sent. Brain Garden's
     * own games and the contact list work from the phone alone; the other buttons lead to the consent and pairing screen.
     */
    private fun showWelcome() {
        welcome = true
        val col = Ui.column(this)
        val hero = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = Ui.gradient(context, Color.parseColor("#2A1E78"), Color.parseColor("#7A45E8"), 28)
            elevation = Ui.dp(context, 6).toFloat()
            setPadding(Ui.dp(context, 24), Ui.dp(context, 26), Ui.dp(context, 24), Ui.dp(context, 26))
        }
        hero.addView(Ui.body(this, "FamilyGuard", Color.parseColor("#D9CCFF")))
        hero.addView(Ui.title(this, "Welcome 👋").apply { setTextColor(Color.WHITE); textSize = 26f })
        hero.addView(Ui.body(this, "Play in Brain Garden now. Connect to your parent to open everything else.", Color.WHITE))
        col.addView(hero, spaced(0))
        col.addView(Ui.button(this, "Connect to my parent") { connect() }, spaced(14))
        val locked = { name: String ->
            AlertDialog.Builder(this).setTitle("$name opens after you connect")
                .setMessage("Ask your parent for the 6-digit code or QR code from the FamilyGuard parent app.")
                .setPositiveButton("Connect") { _, _ -> connect() }
                .setNegativeButton("Not now", null).show()
            Unit
        }
        fun lockedTile(icon: String, name: String, colour: String) = tile(icon, name, colour) { locked(name) }
        col.addView(row(lockedTile("📚", "Learn", "#4338CA"), tile("🌼", "Brain Garden", "#047857") { startActivity(Intent(this, GamesActivity::class.java)) }), spaced(14))
        col.addView(row(lockedTile("📝", "Exit Exam", "#8B21A8"), lockedTile("💬", "Family Chat", "#C2560C")), spaced(10))
        col.addView(row(tile("📇", "My contacts", "#0369A1") { startActivity(Intent(this, ContactsActivity::class.java)) }, lockedTile("⏳", "Ask for more time", "#BE185D")), spaced(10))
        // never let a child think an alert went out when there is nobody to receive it yet
        col.addView(Ui.button(this, "SOS: I need help", Ui.Kind.DANGER) {
            AlertDialog.Builder(this).setTitle("SOS is not connected yet")
                .setMessage("No alert can be sent until this phone is connected to your parent. If you are in danger, call someone you trust or the emergency number now.")
                .setPositiveButton("Connect") { _, _ -> connect() }
                .setNegativeButton("Close", null).show()
        })
        setContentView(ScrollView(this).apply { addView(col); Ui.applyInsets(this) })
    }

    private fun connect() = startActivity(Intent(this, PairActivity::class.java))

    private fun spaced(top: Int) = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = Ui.dp(this@MainActivity, top) }

    private fun tile(icon: String, name: String, colour: String, onClick: () -> Unit) = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER
        val base = Color.parseColor(colour)
        background = Ui.press(Ui.gradient(context, base, Ui.lighter(base, 0.18f)))
        elevation = Ui.dp(context, 4).toFloat()
        setPadding(Ui.dp(context, 10), Ui.dp(context, 18), Ui.dp(context, 10), Ui.dp(context, 18))
        // the picture sits in a soft circle
        addView(TextView(context).apply {
            text = icon; textSize = 28f; gravity = Gravity.CENTER
            background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(Color.parseColor("#33FFFFFF")) }
        }, LinearLayout.LayoutParams(Ui.dp(context, 60), Ui.dp(context, 60)).apply { bottomMargin = Ui.dp(context, 8) })
        addView(TextView(context).apply { text = name; textSize = 15f; gravity = Gravity.CENTER; setTextColor(Color.WHITE); setTypeface(typeface, Typeface.BOLD) })
        isClickable = true
        isFocusable = true
        setOnClickListener { onClick() }
    }

    private fun row(left: View, right: View) = LinearLayout(this).apply {
        clipChildren = false
        for ((i, v) in listOf(left, right).withIndex())
            addView(v, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.MATCH_PARENT, 1f).apply { if (i == 1) leftMargin = Ui.dp(context, 10) })
    }

    /** A heading that shows or hides what belongs to it. */
    private fun sectionHeader(title: String) = Ui.heading(this, title).apply { textSize = 14f; setTextColor(Ui.NAVY); tag = title }

    private fun show(header: TextView, body: View, open: Boolean) {
        body.visibility = if (open) View.VISIBLE else View.GONE
        header.text = "${header.tag}  ${if (open) "▾" else "▸"}"
    }

    private fun section(col: LinearLayout, title: String, open: Boolean = false): LinearLayout {
        val header = sectionHeader(title)
        val body = Ui.card(this)
        show(header, body, open)
        header.setOnClickListener { show(header, body, body.visibility != View.VISIBLE) }
        col.addView(header)
        col.addView(body)
        return body
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
    }

    override fun onResume() {
        super.onResume()
        // unpaired since this screen was built: rebuild it as the welcome screen
        if (!Store.isPaired(this)) { if (!welcome) recreate(); return }
        if (!GuardService.running) GuardService.startSafely(this)
        SyncWorker.schedule(this)
        refresh()
        // opened from the block screen's "Ask support for a break" button
        if (intent.getBooleanExtra(EXTRA_ASK_SUPPORT, false)) { intent.removeExtra(EXTRA_ASK_SUPPORT); askSupport() }
        if (intent.getBooleanExtra(EXTRA_QUIZ, false)) { intent.removeExtra(EXTRA_QUIZ); startQuiz() }
    }

    private fun openLearn(screen: Class<*> = LearnActivity::class.java) {
        // before the rules are allowed the server sends everything switched off, which is not the parent's doing
        if (Store.policy(this)?.optBoolean("controlsAllowed", true) == false) {
            AlertDialog.Builder(this).setTitle("One step first")
                .setMessage("Learn opens once you allow your parent's limits and rules, at the top of this screen.")
                .setPositiveButton("OK", null).show()
            return
        }
        if (Store.policy(this)?.optBoolean("learnEnabled", true) == true) { startActivity(Intent(this, screen)); return }
        AlertDialog.Builder(this).setTitle("Learn is turned off")
            .setMessage("Your parent turned the Learn button off. They can turn it on again in the parent app under Family extras.")
            .setPositiveButton("OK", null).show()
    }

    private fun refresh() {
        val owner = Enforcement.isDeviceOwner(this)
        removePinButton.visibility = if (RemovalPin.parse(Store.policy(this)) != null) android.view.View.VISIBLE else android.view.View.GONE
        val last = Store.lastSync(this)
        val lostLine = if (LostMode.active(this)) "LOST MODE IS ON until " + android.text.format.DateFormat.getTimeFormat(this).format(java.util.Date(Store.lostUntil(this))) +
            ": " + (Store.lostMessage(this) ?: "your family is looking for this phone") + (Store.lostContact(this)?.let { " (call $it)" } ?: "") +
            ". While it is on, this phone shares its location with your family.\n\n" else ""
        status.text = lostLine + "Connected as ${Store.childName(this)}'s phone\n" +
            (if (owner) "Enforcement: strong (apps are suspended by the system)"
            else "Enforcement: basic (blocked apps are covered by a screen; this can be bypassed)") + "\n" +
            Push.statusLine(this) + "\n" +
            RemovalProtection.describe(RemovalProtection.level(this)) + "\n" +
            (if (RemovalPin.parse(Store.policy(this)) != null) "Your parent set a removal password: FamilyGuard can be removed with it, and your parent is told.\n" else "") +
            locationStatusLine() + "\n" +
            "Last sync: " + (if (last == 0L) "never" else android.text.format.DateUtils.getRelativeTimeSpanString(last).toString()) +
            (Store.lastError(this)?.let { "\nLast problem: $it" } ?: "") + "\n" +
            "Blocked on this phone: " + (Store.blocked(this).takeIf { it.isNotEmpty() }?.joinToString() ?: "none")

        // Until this phone's owner taps Allow, the limits and rules are not followed. An older server sends no flag: treat that as allowed.
        allowBox.removeAllViews()
        val allowed = Store.policy(this)?.optBoolean("controlsAllowed", true) ?: true
        allowBox.visibility = if (allowed) android.view.View.GONE else android.view.View.VISIBLE
        if (!allowed) {
            allowBox.addView(Ui.body(this, "Your parent wants to set screen-time limits and rules on this phone.\n\nNothing is enforced until you allow it. Your parent can already see what you read on the first screen. Talk with your parent first if you have questions.", Ui.NAVY))
            allowBox.addView(Ui.button(this, "Allow my parent's limits and rules") { allowControls() })
        }

        perms.removeAllViews()
        missing = 0
        permRow("Usage access (needed to measure app time)", Enforcement.hasUsageAccess(this)) {
            startActivity(Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS))
        }
        if (!owner) permRow("Display over other apps (needed to show the block screen)", Enforcement.hasOverlay(this)) {
            startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName")))
        }
        if (!owner) permRow("Removal protection (FamilyGuard cannot be removed without your parent's OK)", RemovalProtection.isAdminActive(this)) {
            startActivityForResult(RemovalProtection.adminRequestIntent(this), 78)
        }
        if (Store.policy(this)?.optBoolean("locationSharingEnabled", false) == true) {
            permRow("Location (your parent turned sharing on; lets your parent see this phone's last known location)", LocationReporter.hasFineLocation(this)) {
                requestPermissions(arrayOf(android.Manifest.permission.ACCESS_FINE_LOCATION, android.Manifest.permission.ACCESS_COARSE_LOCATION), 79)
            }
            if (LocationReporter.hasFineLocation(this) && android.os.Build.VERSION.SDK_INT >= 29) {
                permRow("Location, all the time (so it still works when FamilyGuard is not open)", LocationReporter.hasBackgroundLocation(this)) {
                    requestPermissions(arrayOf(android.Manifest.permission.ACCESS_BACKGROUND_LOCATION), 80)
                }
            }
        }
        if (!BuildConfig.PLAY_STORE && ExtrasRules.sosPhone(Store.policy(this)) != null) {
            permRow("Text messages (for danger help: your location is texted to your parent only when you press the power button 4 times)", DangerSms.allowed(this)) {
                requestPermissions(arrayOf(android.Manifest.permission.SEND_SMS), 84)
            }
        }
        if (CallControls.policy(this).needsScreening && CallScreening.available()) {
            permRow("Call screening (needed so FamilyGuard can apply your parent's call rules: approved numbers, blocked numbers and quiet hours)", CallScreening.held(this)) {
                CallScreening.requestIntent(this)?.let { startActivityForResult(it, 81) }
            }
        }
        val callRules = CallControls.policy(this)
        if ((callRules.trustedOnly || callRules.blocked.isNotEmpty()) && CallScreening.available()) {
            permRow("Outgoing call blocking (so calls you make to numbers your parent does not allow are stopped)", CallScreening.outgoingHeld(this)) {
                CallScreening.outgoingIntent(this)?.let { startActivityForResult(it, 86) }
            }
        }
        if (callRules.needsScreening && CallScreening.available()) {
            permRow("Contacts (so your parent's call rules also cover saved contacts. Your contacts are sent to your parent only if you turn sharing on in My contacts)", CallScreening.seesContacts(this)) {
                requestPermissions(arrayOf(android.Manifest.permission.READ_CONTACTS), 87)
            }
        }
        if (!DnsFilterService.rulesFromPolicy(Store.policy(this)).isEmpty || WebProtectionPolicy.fromPolicy(Store.policy(this)).needsFilter) {
            val vpnIntent = DnsFilterService.permissionIntent(this)
            permRow("VPN permission (needed to block websites and apply internet protection; only DNS lookups are filtered)", vpnIntent == null) {
                vpnIntent?.let { startActivityForResult(it, 77) }
            }
        }
        if (DataLimitRules.limitBytes(Store.policy(this)) != null) {
            val vpnIntent = DnsFilterService.permissionIntent(this)
            permRow("VPN permission (needed to stop mobile internet when today's data is used up; what you send is not read)", vpnIntent == null) {
                vpnIntent?.let { startActivityForResult(it, 77) }
            }
        }
        renderCamera()
        renderCalls()

        // A missing permission is the first thing to see; when all is well the list stays folded away.
        permsHeader.tag = if (missing > 0) "⚠️ Finish setting up ($missing)" else "✅ All permissions on"
        show(permsHeader, perms, missing > 0)
        permsHeader.setOnClickListener { show(permsHeader, perms, perms.visibility != View.VISIBLE) }
        greeting.text = "Hi, ${Store.childName(this)} 👋"
        headline.text = lostLine + (if (missing > 0) "Some things need your attention below." else "This phone is connected to your family.") +
            (Store.lastError(this)?.let { "\nLast problem: $it" } ?: "")
        // something waiting for the child's answer must not stay hidden
        val cameraAsk = RemoteCameraPolicy.enabled(Store.policy(this)) && !RemoteCamera.consent(this)
        val callsAsk = !BuildConfig.PLAY_STORE && CallControls.policy(this).logEnabled && !CallControls.consent(this)
        if (cameraAsk || callsAsk) (privacyBody.parent as LinearLayout).let { parent ->
            show(parent.getChildAt(parent.indexOfChild(privacyBody) - 1) as TextView, privacyBody, true)
        }
        val (trusted, contacts) = TrustedRules.fromPolicy(Store.policy(this))
        val notes = ArrayList<String>()
        if (trusted) notes.add("Trusted contacts is on: calls to and from numbers that are not on your parent's list (${contacts.size} approved) are rejected, except emergency numbers. FamilyGuard cannot control text messages." + (if (CallScreening.held(this)) "" else " It is not active yet: grant call screening above."))
        if (!DnsFilterService.rulesFromPolicy(Store.policy(this)).isEmpty || WebProtectionPolicy.fromPolicy(Store.policy(this)).needsFilter) notes.add("While website rules or internet protection are on, FamilyGuard counts which websites (domain names only, never pages, searches or messages) were looked up, and your parent sees the totals by category.")
        WebProtectionPolicy.fromPolicy(Store.policy(this)).let { wp ->
            if (wp.blocking) {
                val names = wp.categories.joinToString(", ") { when (it) { WebCat.ADULT -> "adult"; WebCat.GAMBLING -> "gambling"; WebCat.HARMFUL -> "scam, phishing and malware"; WebCat.DANGEROUS -> "dangerous-content" } }
                notes.add("Internet protection is on: websites in these groups are blocked: $names. If you try to open one, your parent is told, with the website name." +
                    (if (wp.aiCheck) " Names of websites FamilyGuard does not know yet are sent to your family's server and an AI to be checked. Only the name, never the page, your searches or what you type." else ""))
            }
            if (WebCat.ADULT in wp.categories) notes.add("To block adult sites, the names of websites this phone looks up are checked by Cloudflare's family filter.")
            if (wp.safeSearch) notes.add("Safe search is on for Google, Bing, YouTube and DuckDuckGo.")
        }
        if (RemoteCameraPolicy.enabled(Store.policy(this))) {
            notes.add("Remote camera: your parent turned it on. " + if (RemoteCamera.consent(this)) "You allowed it, so your parent can ask this phone for a photo or a short video (no sound). You always see it happen and can press Stop." else "It does nothing until you allow it in the Remote camera section.")
        }
        supportNote()?.let { notes.add(it) }
        DataLimitRules.limitBytes(Store.policy(this))?.let { notes.add("Mobile data limit: ${DataUsage.mb(it)} a day. After that, mobile internet stops until tomorrow. Wi-Fi, calls and text messages still work.") }
        ExtrasRules.phoneFreeLine(Store.policy(this))?.let { notes.add(it) }
        if (!BuildConfig.PLAY_STORE && ExtrasRules.sosPhone(Store.policy(this)) != null) notes.add("Danger help: press the power button 4 times quickly and your location is texted to your parent. Nothing shows on the screen.")
        contactButton.visibility = if (Store.policy(this)?.optBoolean("trustedContactsOnly", false) == true) android.view.View.VISIBLE else android.view.View.GONE
        quizButton.visibility = if (ExtrasRules.quizEnabled(Store.policy(this))) android.view.View.VISIBLE else android.view.View.GONE
        notes.add("The SOS button sends your parent an alert, with your location if you allow it.")
        if (Store.policy(this)?.optBoolean("locationSharingEnabled", false) == true) {
            notes.add("While location sharing is on, your family can be told where this phone last was, as often as your parent chooses. The message names a place such as School and does not show coordinates.")
        }
        val lines = Store.policy(this)?.let { PolicyEngine(it, java.time.ZoneId.systemDefault()).describe() }.orEmpty()
        val blocked = Store.blocked(this)
        rules.text = (lines + blocked.map { "Blocked app: $it" } + notes).joinToString("\n").ifEmpty { "No rules right now." }
        usage.text = if (!Enforcement.hasUsageAccess(this)) "Grant usage access first." else
            Device.usageForDay(this, 0).take(10).joinToString("\n") { "${it.pkg}  ${Ui.fmtMs(it.foregroundMs)}  (${it.launches} opens)" }
                .ifEmpty { "No usage recorded yet today." } + mobileData()
        log.text = Store.logText(this)
    }

    /** The same mobile data amounts the parent can see. */
    private fun mobileData(): String {
        val used = DataUsage.forDay(this, 0)
        if (used.isEmpty()) return ""
        return "\n\nMobile data today: ${DataUsage.mb(used.sumOf { it.second })}\n" +
            used.take(5).joinToString("\n") {
                val name = when (it.first) { DataUsage.OTHER -> "Phone system"; DataUsage.HOTSPOT -> "Hotspot sharing"; else -> it.first }
                "$name  ${DataUsage.mb(it.second)}"
            }
    }


    /** What FamilyGuard support has done about a break request, in words the child can read; null when there is nothing to say. */
    private fun supportNote(): String? {
        val p = Store.policy(this) ?: return null
        val until = PolicyEngine.breakUntil(p)
        if (until > System.currentTimeMillis() + Store.clockSkewMs(this)) {
            val clock = java.text.DateFormat.getTimeInstance(java.text.DateFormat.SHORT).format(java.util.Date(until))
            if (PolicyEngine.breakUntil(p, "parentUnlockUntil") == until) return "Your parent unlocked this phone until $clock. Bedtime, school time and limits are paused until then."
            return "FamilyGuard support gave you a break until $clock. Bedtime, school time and limits are paused until then. Your parent was told."
        }
        val r = p.optJSONObject("latestTimeRequest") ?: return null
        if (r.optString("audience") != "SUPPORT") return null
        return when (r.optString("status")) {
            "PENDING" -> "Your request to FamilyGuard support is waiting for an answer."
            "DECLINED" -> "FamilyGuard support could not give you a break this time. Please ask your parent."
            else -> null
        }
    }

    /** Trusted contacts is on and someone is missing from the list: the child asks, the parent decides. */
    private fun askContact() {
        val name = EditText(this).apply { hint = "Name"; setSingleLine(true) }
        val phone = EditText(this).apply { hint = "Phone number, for example +251911234567"; inputType = InputType.TYPE_CLASS_PHONE }
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; setPadding(Ui.dp(context, 20), Ui.dp(context, 8), Ui.dp(context, 20), 0)
            addView(name); addView(phone)
        }
        AlertDialog.Builder(this).setTitle("Please add this number").setView(box)
            .setPositiveButton("Ask my parent") { _, _ ->
                val n = name.text.toString().trim()
                val number = phone.text.toString().replace(" ", "")
                if (n.isEmpty() || !number.matches(Regex("\\+[1-9][0-9]{6,14}"))) {
                    Toast.makeText(this, "Enter a name and a number that starts with +", Toast.LENGTH_LONG).show(); return@setPositiveButton
                }
                thread {
                    val msg = try { Api.call(this, "POST", "/device/contact-requests", org.json.JSONObject().put("name", n).put("phone", number)); "Your parent was asked." }
                    catch (e: Exception) { "Could not send: ${e.message?.take(100)}" }
                    runOnUiThread { Toast.makeText(this, msg, Toast.LENGTH_LONG).show() }
                }
            }
            .setNegativeButton("Cancel", null).show()
    }

    /** "Answer to unlock": the questions come from the server, which keeps the answers and gives the minutes. */
    private fun startQuiz() {
        thread {
            try {
                val quiz = Api.obj(this, "POST", "/device/quiz", org.json.JSONObject())
                runOnUiThread { showQuiz(quiz) }
            } catch (e: Exception) {
                runOnUiThread { Toast.makeText(this, "No questions right now: ${e.message?.take(100)}", Toast.LENGTH_LONG).show() }
            }
        }
    }

    private fun showQuiz(quiz: org.json.JSONObject) {
        val questions = quiz.getJSONArray("questions")
        val inputs = ArrayList<EditText>()
        val box = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(Ui.dp(context, 20), Ui.dp(context, 8), Ui.dp(context, 20), 0) }
        for (i in 0 until questions.length()) {
            box.addView(TextView(this).apply { text = "${questions.getString(i)} ="; textSize = 18f })
            val input = EditText(this).apply { inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_SIGNED }
            inputs.add(input); box.addView(input)
        }
        AlertDialog.Builder(this).setTitle("All 5 right = ${quiz.getInt("minutes")} minutes").setView(ScrollView(this).apply { addView(box) })
            .setPositiveButton("Check") { _, _ ->
                val answers = org.json.JSONArray()
                for (input in inputs) answers.put(input.text.toString().toIntOrNull() ?: -999999)
                thread {
                    val msg = try {
                        val r = Api.obj(this, "POST", "/device/quiz/${quiz.getString("id")}/answers", org.json.JSONObject().put("answers", answers))
                        if (r.getBoolean("passed")) { Sync.runOnce(this); "Well done! You earned ${r.getInt("minutes")} minutes." }
                        else "${r.getInt("right")} of ${r.getInt("of")} right. Try a new set."
                    } catch (e: Exception) { "Could not check the answers: ${e.message?.take(80)}" }
                    runOnUiThread { Toast.makeText(this, msg, Toast.LENGTH_LONG).show(); refresh() }
                }
            }
            .setNegativeButton("Cancel", null).show()
    }

    /** For when no parent can be reached. Says plainly what support can do and that the parent is told, then sends the request. */
    private fun askSupport() {
        val minutes = EditText(this).apply { hint = "Minutes (5-120)"; inputType = InputType.TYPE_CLASS_NUMBER; setText("30") }
        val reason = EditText(this).apply { hint = "Why do you need it?"; setSingleLine(false); maxLines = 3 }
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; setPadding(Ui.dp(context, 20), Ui.dp(context, 8), Ui.dp(context, 20), 0)
            addView(TextView(context).apply { text = "Use this only if no parent can be reached. FamilyGuard support can pause bedtime, school time and limits for up to 2 hours. Your parent is told that you asked and what support decides." ; setPadding(0, 0, 0, Ui.dp(context, 8)) })
            addView(minutes); addView(reason)
        }
        AlertDialog.Builder(this).setTitle("Ask support for a break").setView(box)
            .setPositiveButton("Send") { _, _ ->
                val m = minutes.text.toString().toIntOrNull()
                if (m == null || m !in 5..120) { Toast.makeText(this, "Enter 5 to 120 minutes", Toast.LENGTH_LONG).show(); return@setPositiveButton }
                if (reason.text.isBlank()) { Toast.makeText(this, "Say why you need it, so support can decide", Toast.LENGTH_LONG).show(); return@setPositiveButton }
                thread {
                    val msg = try { Sync.requestSupport(this, m, reason.text.toString()); "Sent to FamilyGuard support. Your parent was told." }
                    catch (e: Exception) { "Could not send the request: ${e.message?.take(80)}" }
                    runOnUiThread { Toast.makeText(this, msg, Toast.LENGTH_LONG).show() }
                }
            }
            .setNegativeButton("Cancel", null).show()
    }

    /** The child's own switch for the remote camera, what it does in plain words, and every request so far. */
    private fun renderCamera() {
        cameraBox.removeAllViews()
        val policyOn = RemoteCameraPolicy.enabled(Store.policy(this))
        val consent = RemoteCamera.consent(this)
        cameraBox.addView(Ui.body(this, when {
            consent && policyOn -> "On. Your parent can ask this phone for a photo or a short video (no sound). You always see it happen, and every request is listed below."
            consent -> "You allowed it, but your parent has not turned it on, so nothing can happen."
            policyOn -> "Your parent turned this on. Nothing happens until you allow it here."
            else -> "Off. Your parent has not turned this on."
        }))
        if (policyOn && !consent) cameraBox.addView(Ui.button(this, "Read what this does, then decide") { askCameraConsent() })
        if (consent) {
            if (!RemoteCamera.hasPermission(this)) {
                cameraBox.addView(Ui.body(this, "✗ Camera permission is off, so requests cannot be carried out.", android.graphics.Color.rgb(176, 0, 32)))
                cameraBox.addView(Ui.button(this, "Grant camera permission") { requestPermissions(arrayOf(android.Manifest.permission.CAMERA), 82) })
            }
            cameraBox.addView(Ui.button(this, "Turn the remote camera off") {
                RemoteCamera.setConsent(this, false)
                Toast.makeText(this, "Turned off. Your parent is told.", Toast.LENGTH_LONG).show()
                refresh()
            })
        }
        val fmt = android.text.format.DateFormat.getTimeFormat(this)
        val hist = RemoteCamera.history(this).take(8)
        if (hist.isNotEmpty()) {
            cameraBox.addView(Ui.body(this, "Requests so far:", Ui.MUTED))
            for (e in hist) cameraBox.addView(Ui.body(this, CaptureHistory.line(e, android.text.format.DateUtils.getRelativeTimeSpanString(e.at).toString() + " (" + fmt.format(java.util.Date(e.at)) + ")"), Ui.MUTED))
        }
    }

    /** What the call rules are, and the child's own switch for sharing the call log. */
    private fun renderCalls() {
        callsBox.removeAllViews()
        val cp = CallControls.policy(this)
        val lines = CallRules.describe(cp)
        for (l in lines) callsBox.addView(Ui.body(this, l))
        if (BuildConfig.PLAY_STORE) {
            // The Play version cannot read the call log, so it never asks to share it.
            if (lines.isEmpty()) callsBox.addView(Ui.body(this, "Your parent has not set any call rules."))
        } else if (!cp.logEnabled) {
            if (lines.isEmpty()) callsBox.addView(Ui.body(this, "Your parent has not set any call rules, and is not asking to see your calls."))
        } else {
            val on = CallControls.consent(this)
            callsBox.addView(Ui.body(this, when {
                on && CallControls.hasPermission(this) -> "Sharing is on. Your parent sees who called or was called, when, and for how long, for calls from the time you turned this on. Never what was said, and never your messages."
                on -> "You allowed sharing, but Android's call-log permission is off, so nothing is shared yet."
                else -> "Your parent asked to see who calls you and who you call (not what is said). Nothing is shared until you allow it here."
            }))
            if (!on) callsBox.addView(Ui.button(this, "Read what this shares, then decide") { askCallConsent() })
            else {
                if (!CallControls.hasPermission(this)) {
                    callsBox.addView(Ui.body(this, "✗ Call-log permission is off.", android.graphics.Color.rgb(176, 0, 32)))
                    callsBox.addView(Ui.button(this, "Grant call-log permission") { requestPermissions(arrayOf(android.Manifest.permission.READ_CALL_LOG), 83) })
                } else if (CallControls.sharedCount(this) > 0) {
                    callsBox.addView(Ui.body(this, "Shared so far: ${CallControls.sharedCount(this)} calls. Last: " + android.text.format.DateUtils.getRelativeTimeSpanString(CallControls.lastShared(this)), Ui.MUTED))
                }
                callsBox.addView(Ui.button(this, "Stop sharing my calls") {
                    CallControls.setConsent(this, false)
                    Toast.makeText(this, "Turned off. Your parent is told.", Toast.LENGTH_LONG).show()
                    refresh()
                })
            }
        }
        val asks = CallControls.asks(this)
        if (asks.isNotEmpty()) {
            callsBox.addView(Ui.body(this, "Asks to call your parent:", Ui.MUTED))
            for ((at, line) in asks) callsBox.addView(Ui.body(this, "$line, " + android.text.format.DateUtils.getRelativeTimeSpanString(at), Ui.MUTED))
        }
    }

    private fun askCallConsent() {
        AlertDialog.Builder(this).setTitle("Share your calls with your parent?")
            .setMessage(
                "If you allow this, your parent sees a list of your calls: the phone number (and the name if it is saved in your phone), whether it was incoming, outgoing, missed or rejected, when, and how long.\n\n" +
                "• It starts from now. Your older calls are not shared.\n" +
                "• Never what was said. Calls are not recorded. Your text messages and chats are not read.\n" +
                "• If a number you do not know keeps calling, your parent may be told.\n" +
                "• The list is deleted automatically after 30 days.\n" +
                "• You can stop sharing here at any time. Your parent is told.")
            .setPositiveButton("Allow") { _, _ ->
                CallControls.setConsent(this, true)
                if (!CallControls.hasPermission(this)) requestPermissions(arrayOf(android.Manifest.permission.READ_CALL_LOG), 83)
                refresh()
            }
            .setNegativeButton("Not now", null).show()
    }

    private fun askCameraConsent() {
        val secs = RemoteCameraPolicy.maxSeconds(Store.policy(this))
        AlertDialog.Builder(this).setTitle("Allow the remote camera?")
            .setMessage(
                "If you allow this, your parent can ask this phone to take one photo or record a short video (up to $secs seconds) with the front or back camera.\n\n" +
                "• You always see it: the camera opens on your screen, Android shows its camera indicator, and you can press Stop.\n" +
                "• Every request is listed here, with who asked and when.\n" +
                "• The photo or video is sent to your parent over a secure connection and deleted from this phone. Your parent keeps it only for the time they chose.\n" +
                "• The microphone is never used. Nothing is recorded in secret.\n" +
                "• You can turn this off here at any time. Your parent is told.")
            .setPositiveButton("Allow") { _, _ ->
                RemoteCamera.setConsent(this, true)
                if (!RemoteCamera.hasPermission(this)) requestPermissions(arrayOf(android.Manifest.permission.CAMERA), 82)
                refresh()
            }
            .setNegativeButton("Not now", null).show()
    }

    private fun locationStatusLine(): String {
        val enabled = Store.policy(this)?.optBoolean("locationSharingEnabled", false) == true
        return when {
            !enabled -> "Location sharing: off"
            LocationReporter.isReady(this) -> "Location sharing: on (your parent can see this phone's last known location)"
            else -> "Location sharing: on, but needs the location permission below"
        }
    }

    private fun permRow(label: String, ok: Boolean, fix: () -> Unit) {
        if (!ok) missing++
        perms.addView(Ui.body(this, (if (ok) "✓ " else "✗ ") + label, if (ok) android.graphics.Color.rgb(18, 128, 92) else android.graphics.Color.rgb(176, 0, 32)).apply { setPadding(0, Ui.dp(context, 4), 0, Ui.dp(context, 4)) })
        if (!ok) perms.addView(Ui.button(this, "Grant") { fix() })
    }

    /** Only offered when a guardian has set a removal password; shown with what happens, so nothing is hidden from the child. */
    private fun removeWithPin() {
        val hash = RemovalPin.parse(Store.policy(this))
        if (hash == null) { Toast.makeText(this, "Your parent has not set a removal password. Use \"Ask my parent\" instead.", Toast.LENGTH_LONG).show(); return }
        val left = RemovalPin.lockedFor(Store.removalPinAttempts(this), System.currentTimeMillis())
        if (left > 0) { Toast.makeText(this, "Too many wrong tries. Try again in ${RemovalPin.lockText(left)}.", Toast.LENGTH_LONG).show(); return }
        val input = EditText(this).apply {
            hint = "Removal password"; inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
            filters = arrayOf(android.text.InputFilter.LengthFilter(8))
        }
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; setPadding(Ui.dp(context, 20), Ui.dp(context, 8), Ui.dp(context, 20), 0)
            addView(input)
        }
        AlertDialog.Builder(this).setTitle("Remove FamilyGuard")
            .setMessage("Enter the password your parent chose. Your parent is told when FamilyGuard is removed, and this phone is no longer protected. This phone must be online so they can be told.")
            .setView(box)
            .setPositiveButton("Remove") { _, _ -> tryRemoval(input.text.toString(), hash) }
            .setNegativeButton("Cancel", null).show()
    }

    private fun tryRemoval(pin: String, hash: RemovalPin.Hash) {
        thread { // PBKDF2 is slow on purpose
            val now = System.currentTimeMillis()
            val msg: String
            if (RemovalPin.verify(pin, hash)) {
                msg = try {
                    Sync.reportRemovalPin(this, "REMOVED") // the family must be told first; if that cannot happen, nothing is removed
                    Store.setRemovalPinAttempts(this, RemovalPin.FRESH)
                    Sync.handleUnpaired(this)
                    "FamilyGuard is released. You can uninstall it now."
                } catch (e: Exception) {
                    "Could not reach the server, so your parent could not be told. Connect to the internet and try again."
                }
            } else {
                val o = RemovalPin.afterWrong(Store.removalPinAttempts(this), now)
                Store.setRemovalPinAttempts(this, o.attempts)
                if (o.lockedNow) {
                    try { Sync.reportRemovalPin(this, "WRONG_ATTEMPTS", RemovalPin.MAX_TRIES) } catch (_: Exception) { Store.log(this, "could not report wrong removal passwords") }
                    msg = "Wrong password. Removal is locked for ${RemovalPin.lockText(RemovalPin.LOCK_MS)} and your parent was told."
                } else msg = "Wrong password. ${RemovalPin.triesLeft(o.attempts)} tries left."
            }
            runOnUiThread {
                Toast.makeText(this, msg, Toast.LENGTH_LONG).show()
                if (!Store.isPaired(this)) recreate()
            }
        }
    }

    private fun askRemoval() {
        val reason = EditText(this).apply { hint = "Why? (optional)"; inputType = InputType.TYPE_CLASS_TEXT }
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; setPadding(Ui.dp(context, 20), Ui.dp(context, 8), Ui.dp(context, 20), 0)
            addView(reason)
        }
        AlertDialog.Builder(this).setTitle("Ask your parent to allow removal")
            .setMessage("Your parent gets a message and decides. FamilyGuard stays on until they allow it in the parent app.")
            .setView(box)
            .setPositiveButton("Send") { _, _ ->
                thread {
                    val msg = try { Sync.requestRemoval(this, reason.text.toString()) } catch (e: Exception) { "Could not send the request: ${e.message?.take(80)}" }
                    runOnUiThread { Toast.makeText(this, msg, Toast.LENGTH_LONG).show() }
                }
            }
            .setNegativeButton("Cancel", null).show()
    }

    private fun allowControls() {
        thread {
            val ok = try { Api.call(this, "POST", "/device/controls/allow", JSONObject()); true } catch (e: Exception) { false }
            if (ok) Sync.runOnce(this)
            runOnUiThread {
                Toast.makeText(this, if (ok) "Allowed. Your parent's limits and rules now apply." else "Could not send that. Check the internet and try again.", Toast.LENGTH_LONG).show()
                if (Store.isPaired(this)) refresh()
            }
        }
    }

    private fun syncNow() {
        Toast.makeText(this, "Syncing…", Toast.LENGTH_SHORT).show()
        thread {
            val r = Sync.runOnce(this)
            runOnUiThread {
                Toast.makeText(this, if (r == "ok") "Synced" else r, Toast.LENGTH_LONG).show()
                if (Store.isPaired(this)) refresh() else recreate()
            }
        }
    }

    /** Goes to FamilyGuard staff, not to the parent. Says so plainly, and that it is not the emergency button. */
    private fun askComplaint() {
        val categories = arrayOf("SAFETY" to "I do not feel safe", "APP_PROBLEM" to "The app has a problem", "OTHER" to "Something else")
        val kind = Spinner(this).apply { adapter = ArrayAdapter(context, android.R.layout.simple_spinner_dropdown_item, categories.map { it.second }) }
        val text = EditText(this).apply { hint = "What happened?"; setSingleLine(false); maxLines = 5; filters = arrayOf(android.text.InputFilter.LengthFilter(1000)) }
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; setPadding(Ui.dp(context, 20), Ui.dp(context, 8), Ui.dp(context, 20), 0)
            addView(Ui.body(context, "People who work for FamilyGuard read this. Your parent does not see it in the app. It is not an emergency service: if you are in danger now, call the police or an adult you trust."))
            addView(kind); addView(text)
        }
        AlertDialog.Builder(this).setTitle("Tell FamilyGuard").setView(box)
            .setPositiveButton("Send") { _, _ ->
                val message = text.text.toString().trim()
                if (message.length < 3) { Toast.makeText(this, "Write a few words first", Toast.LENGTH_LONG).show(); return@setPositiveButton }
                val category = categories[kind.selectedItemPosition].first
                thread {
                    val result = try {
                        Api.call(this, "POST", "/device/complaints", JSONObject().put("category", category).put("message", message))
                        "Sent. Look in \"My messages\" for the answer."
                    } catch (e: Exception) { "Could not send it. Check the internet and try again." }
                    runOnUiThread { Toast.makeText(this, result, Toast.LENGTH_LONG).show() }
                }
            }
            .setNegativeButton("Cancel", null).show()
    }

    private fun showComplaints() {
        thread {
            val text = try {
                val list = Api.arr(this, "/device/complaints")
                (0 until list.length()).joinToString("\n\n") {
                    val c = list.getJSONObject(it)
                    "You: ${c.getString("message")}\n" + (if (c.isNull("reply")) "No answer yet." else "FamilyGuard: ${c.getString("reply")}")
                }.ifEmpty { "You have not sent any messages." }
            } catch (e: Exception) { "Could not load your messages. Check the internet and try again." }
            runOnUiThread {
                if (isFinishing) return@runOnUiThread
                val body = Ui.body(this, text).apply { setPadding(Ui.dp(context, 20), Ui.dp(context, 8), Ui.dp(context, 20), 0) }
                AlertDialog.Builder(this).setTitle("My messages").setView(ScrollView(this).apply { addView(body) }).setPositiveButton("Close", null).show()
            }
        }
    }

    /** Deliberately two steps, so a pocket press cannot alert the family. */
    private fun askSos() {
        val note = android.widget.EditText(this).apply { hint = "What is happening? (optional)"; setSingleLine(false); maxLines = 3 }
        AlertDialog.Builder(this)
            .setTitle("Send an SOS to your family?")
            .setMessage("Your parent will get an alert right away, with where you are if location is allowed.")
            .setView(note)
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Send SOS") { _, _ ->
                val msg = note.text.toString()
                Thread {
                    val text = try { Sync.sendSos(applicationContext, msg) } catch (e: Exception) { "The SOS could not be sent (${e.message ?: "no connection"}). Please call your family." }
                    runOnUiThread { android.widget.Toast.makeText(this, text, android.widget.Toast.LENGTH_LONG).show() }
                }.start()
            }.show()
    }

    private fun askForTime() {
        val minutes = EditText(this).apply { hint = "Minutes (1-240)"; inputType = InputType.TYPE_CLASS_NUMBER; setText("30") }
        val reason = EditText(this).apply { hint = "Why? (optional)"; setSingleLine() }
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; setPadding(Ui.dp(context, 20), Ui.dp(context, 8), Ui.dp(context, 20), 0)
            addView(minutes); addView(reason)
        }
        AlertDialog.Builder(this).setTitle("Ask for more time").setView(box)
            .setPositiveButton("Send") { _, _ ->
                val m = minutes.text.toString().toIntOrNull()
                if (m == null || m !in 1..240) { Toast.makeText(this, "Enter 1 to 240 minutes", Toast.LENGTH_LONG).show(); return@setPositiveButton }
                thread {
                    val msg = try { Sync.requestTime(this, m, reason.text.toString()); "Request sent to your parent" }
                    catch (e: Exception) { "Could not send the request: ${e.message?.take(80)}" }
                    runOnUiThread { Toast.makeText(this, msg, Toast.LENGTH_LONG).show() }
                }
            }
            .setNegativeButton("Cancel", null).show()
    }
}
