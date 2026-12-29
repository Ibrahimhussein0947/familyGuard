package com.familyguard.child

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.pm.PackageManager
import android.os.Bundle
import android.provider.ContactsContract.CommonDataKinds.Phone
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Toast
import org.json.JSONArray
import org.json.JSONObject
import kotlin.concurrent.thread

/**
 * The child's saved contacts, with a Block button for each, and the switch that shares the list with their parent. Nothing leaves
 * the phone unless that switch is on. Messages and what is said in calls are never read.
 */
class ContactsActivity : Activity() {
    private data class Block(val name: String, val phone: String, val byChild: Boolean)

    private lateinit var top: LinearLayout
    private lateinit var list: LinearLayout
    private var people = emptyList<ContactsRules.Person>()
    private var blocks = emptyList<Block>()
    private var shared = false
    private var loaded = false
    private var query = ""

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        val col = Ui.column(this)
        col.addView(Ui.title(this, "My contacts"))
        top = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        col.addView(top)
        col.addView(EditText(this).apply {
            hint = "Search a name or number"
            inputType = InputType.TYPE_CLASS_TEXT
            addTextChangedListener(object : TextWatcher {
                override fun afterTextChanged(s: Editable?) { query = s?.toString().orEmpty(); renderList() }
                override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
                override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            })
        })
        list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        col.addView(list)
        setContentView(ScrollView(this).apply { Ui.applyInsets(this); addView(col) })
        if (!allowed()) requestPermissions(arrayOf(Manifest.permission.READ_CONTACTS), 1)
        load()
    }

    override fun onRequestPermissionsResult(code: Int, permissions: Array<out String>, results: IntArray) {
        super.onRequestPermissionsResult(code, permissions, results)
        load()
    }

    private fun allowed() = checkSelfPermission(Manifest.permission.READ_CONTACTS) == PackageManager.PERMISSION_GRANTED

    private fun read(): List<ContactsRules.Person> {
        if (!allowed()) return emptyList()
        val rows = ArrayList<Pair<String, String>>()
        contentResolver.query(Phone.CONTENT_URI, arrayOf(Phone.DISPLAY_NAME, Phone.NUMBER), null, null, null)?.use {
            while (it.moveToNext()) rows.add((it.getString(0) ?: "") to (it.getString(1) ?: ""))
        }
        return ContactsRules.people(rows)
    }

    private fun load() {
        render()
        thread {
            val found = read()
            // not connected to a parent yet: the list is only shown, and there is no server to ask
            if (!Store.isPaired(this)) {
                runOnUiThread { people = found; render() }
                return@thread
            }
            val state = runCatching { Api.obj(this, "GET", "/device/contacts") }.getOrNull()
            // The parent sees the list as it is now, so it is sent again each time this screen is opened.
            if (state?.optBoolean("shared") == true && allowed()) runCatching { send(true, found) }
            runOnUiThread {
                people = found
                if (state != null) {
                    loaded = true
                    shared = state.optBoolean("shared")
                    val a = state.getJSONArray("blocked")
                    blocks = (0 until a.length()).map { a.getJSONObject(it) }.map { Block(it.getString("name"), it.getString("phone"), it.optBoolean("addedByChild")) }
                } else toast("Could not reach your family's server. Check the internet and open this again.")
                render()
            }
        }
    }

    private fun send(share: Boolean, found: List<ContactsRules.Person>) {
        val contacts = JSONArray()
        if (share) found.flatMap { p -> p.phones.map { p.name to it } }.distinctBy { it.second }.take(ContactsRules.MAX_SHARED)
            .forEach { contacts.put(JSONObject().put("name", it.first).put("phone", it.second)) }
        Api.call(this, "PUT", "/device/contacts", JSONObject().put("share", share).put("contacts", contacts))
    }

    private fun render() {
        top.removeAllViews()
        if (!allowed()) {
            top.addView(Ui.body(this, "FamilyGuard needs your OK to show your saved contacts.", Ui.NAVY))
            top.addView(Ui.button(this, "Allow contacts") { requestPermissions(arrayOf(Manifest.permission.READ_CONTACTS), 1) })
        }
        if (!Store.isPaired(this)) top.addView(Ui.body(this, "Your contacts stay on this phone. To block a number, connect to your parent first.", Ui.NAVY))
        if (loaded) top.addView(Ui.card(this).apply {
            addView(Ui.body(context, if (shared) "Your parent can see the names and numbers in your contacts, and can block them. Messages and what you say in calls are never shared."
                else "Your contacts stay on this phone. You can share the names and numbers with your parent so they can help you block people.", Ui.NAVY))
            if (shared) addView(Ui.button(context, "Stop sharing my contacts", Ui.Kind.QUIET) { setShared(false) })
            else if (allowed()) addView(Ui.button(context, "Share my contacts with my parent", Ui.Kind.QUIET) { confirmShare() })
        })
        if (loaded) top.addView(Ui.button(this, "Block another number", Ui.Kind.QUIET) { askNumber() })
        if (blocks.isNotEmpty()) {
            top.addView(Ui.heading(this, "Blocked"))
            for (b in blocks) top.addView(row(b.name, b.phone + if (b.byChild) "  ·  blocked by you" else "  ·  blocked by your parent") {
                if (b.byChild) confirm("Unblock ${b.name}?", "${b.phone} will be able to call you again.", "Unblock") { save(blocks.filter { it.byChild && it.phone != b.phone }) }
                else toast("Only your parent can unblock this number.")
            })
            if (!CallScreening.held(this) && CallScreening.available()) {
                top.addView(Ui.body(this, "Blocking is not active yet on this phone.", Ui.RED))
                top.addView(Ui.button(this, "Turn on call blocking") { CallScreening.requestIntent(this)?.let { startActivityForResult(it, 2) } })
            } else if (!CallScreening.outgoingHeld(this) && CallScreening.available()) {
                top.addView(Ui.button(this, "Also stop my calls to blocked numbers", Ui.Kind.QUIET) { CallScreening.outgoingIntent(this)?.let { startActivityForResult(it, 3) } })
            }
        }
        renderList()
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: android.content.Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        render()
    }

    private fun renderList() {
        list.removeAllViews()
        val found = people.filter { ContactsRules.matches(it, query) }
        list.addView(Ui.heading(this, "Saved contacts (${found.size})"))
        for (p in found.take(150)) {
            val blocked = p.phones.any { isBlocked(it) != null }
            list.addView(row(p.name, p.phones.joinToString() + if (blocked) "  ·  blocked" else "") { details(p) })
        }
        if (found.size > 150) list.addView(Ui.body(this, "Search to find the others."))
    }

    private fun row(name: String, detail: String, onClick: () -> Unit) = Ui.card(this).apply {
        (layoutParams as LinearLayout.LayoutParams).topMargin = Ui.dp(context, 8)
        addView(Ui.body(context, name, Ui.NAVY).apply { textSize = 16f; setTypeface(typeface, android.graphics.Typeface.BOLD) })
        addView(Ui.body(context, detail, Ui.MUTED))
        setOnClickListener { onClick() }
    }

    private fun isBlocked(phone: String) = blocks.firstOrNull { TrustedRules.sameNumber(it.phone, phone) }

    private fun details(p: ContactsRules.Person) {
        val found = p.phones.mapNotNull { isBlocked(it) }
        val mine = found.filter { it.byChild }.map { it.phone }.toSet()
        val dialog = AlertDialog.Builder(this).setTitle(p.name).setMessage(p.phones.joinToString("\n") + if (found.isNotEmpty()) "\n\nBlocked" else "").setNegativeButton("Close", null)
        if (loaded && mine.isNotEmpty()) dialog.setPositiveButton("Unblock") { _, _ -> save(blocks.filter { it.byChild && it.phone !in mine }) }
        else if (loaded && found.isEmpty()) dialog.setPositiveButton("Block") { _, _ -> save(blocks.filter { it.byChild } + p.phones.map { Block(p.name, it, true) }) }
        dialog.show()
    }

    private fun askNumber() {
        val input = EditText(this).apply { inputType = InputType.TYPE_CLASS_PHONE; hint = "+251911234567" }
        AlertDialog.Builder(this).setTitle("Block another number").setView(input).setNegativeButton("Cancel", null)
            .setPositiveButton("Block") { _, _ ->
                val phone = ContactsRules.clean(input.text.toString())
                if (phone == null) toast("That does not look like a phone number.") else save(blocks.filter { it.byChild } + Block(phone, phone, true))
            }.show()
    }

    private fun confirmShare() = confirm("Share your contacts?", "Your parent will see the names and numbers saved on this phone. You can stop sharing at any time.", "Share") { setShared(true) }

    private fun confirm(title: String, message: String, yes: String, action: () -> Unit) {
        AlertDialog.Builder(this).setTitle(title).setMessage(message).setNegativeButton("Cancel", null).setPositiveButton(yes) { _, _ -> action() }.show()
    }

    private fun setShared(share: Boolean) = change { send(share, people) }

    /** Replaces the numbers this child blocked. The parent's own blocks are not touched. */
    private fun save(mine: List<Block>) = change {
        val numbers = JSONArray()
        mine.distinctBy { it.phone }.forEach { numbers.put(JSONObject().put("name", it.name).put("phone", it.phone)) }
        Api.call(this, "PUT", "/device/blocked-numbers", JSONObject().put("numbers", numbers))
        Sync.runOnce(this) // fetch the new rules so blocking starts now
    }

    private fun change(action: () -> Unit) {
        thread {
            val error = runCatching(action).exceptionOrNull()
            runOnUiThread {
                if (error != null) toast(if (error is ApiException) message(error) else "Could not save. Check the internet and try again.")
                load()
            }
        }
    }

    private fun message(e: ApiException) = runCatching { JSONObject(e.body).getString("message") }.getOrDefault("Could not save.")

    private fun toast(t: String) = Toast.makeText(this, t, Toast.LENGTH_LONG).show()
}
