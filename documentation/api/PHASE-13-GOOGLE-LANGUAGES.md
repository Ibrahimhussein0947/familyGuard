# Phase 13: Sign in with Google, Amharic and Afaan Oromo

## Sign in with Google

**What it does.** A parent can create an account or sign in with Google instead of a password. On Settings they can
connect or disconnect Google for an existing account. Parents never give FamilyGuard their Google password.

**How the server checks it.** The app sends a Google *ID token*. The server verifies it itself (`backend/src/auth/google.verifier.ts`):
RS256 signature against Google's published keys, the audience (our client id), the issuer, the expiry, and `email_verified`.
It uses Node's `crypto.verify`, never the app's own JWT secret, so a token signed with the wrong algorithm is rejected.

**Account rules**
- A new Google account asks for the same parent/guardian declaration as password sign-up, then creates the family and a Free plan.
- A Google account is found by its Google id (`sub`), never by email.
- If the email already belongs to a password account, Google sign-in is refused with `EMAIL_EXISTS`. The parent signs in with their
  password and connects Google in Settings. We do not link automatically: anyone who can make a Google account with
  someone else's email address must not be able to take over that account.
- A Google-only account cannot disconnect Google (it would have no way in). Deleting such an account asks for a fresh Google sign-in.
- Every create, link and unlink is in the audit log (`USER_REGISTERED` with via=google, `GOOGLE_LINKED`, `GOOGLE_UNLINKED`).

**Endpoints:** `POST /v1/auth/google`, `POST /v1/auth/google/link`, `DELETE /v1/auth/google/link`. Migration `0016_google_login`.

**What you must set up (not done by the code)**
1. In Google Cloud Console create an OAuth consent screen and a **Web application** OAuth client id. Also create an **Android** client
   id for the app's package name with the SHA-1 of the signing key (debug and release keys differ).
2. On the server set `GOOGLE_CLIENT_IDS` to the web client id (comma-separated if there are several). Without it the endpoints answer 503
   and the app keeps working with passwords.
3. Build the app with `--dart-define=GOOGLE_CLIENT_ID=<web client id>`. Without it the Google button is hidden.

**Not covered.** Google sign-in works in the Android build only. The web build does not offer it, because Google requires its own
rendered button there. Sign in with Google has **not been run on a real phone or against Google**: the server logic is tested with
generated keys, the app flow with a fake Google. Try it on a phone with a real client id before you rely on it.

## Languages: English, Amharic (አማርኛ), Afaan Oromo

**What changed.** The parent app has a language choice on the welcome screen and in Settings. It is saved on the phone and on the
account (`PATCH /v1/me {locale}`), so a second phone picks it up. Every visible string goes through `tr('English text')`
(`parent-app/lib/l10n/l10n.dart`); the English text is the key. A missing translation falls back to English, never to a blank.

**Files.** `lib/l10n/am.dart` (Amharic) and `lib/l10n/om.dart` (Afaan Oromo) hold the translations. `test/i18n_test.dart` fails if
a string in the code has no translation, if a translation is no longer used, or if a translation drops or invents a `{placeholder}`.
To add a string: write `tr('…')` in the code, run the tests, then add the two translations the test lists.

**Details**
- Amharic text uses a bundled font (Noto Sans Ethiopic, OFL licence in `assets/fonts/`), so it shows correctly on every phone and offline.
- Flutter has no built-in Material text for Afaan Oromo, so the framework's own dialogs fall back to English while the app's text is in Oromo.
- Month names and weekday letters follow the language. Dates use the Gregorian calendar (not the Ethiopian calendar) and times use the
  12-hour clock with the local AM/PM words, to match the server's reports.

**Read this before launch**
- **The translations have not been reviewed by a native speaker.** They were written by an AI. Have an Amharic speaker and an Afaan Oromo
  speaker read them, especially the privacy and removal wording, before real families rely on them.
- **Not translated yet:** the Android child app (`child-android/`, its screens and notifications) and the text the *server* writes
  (alert titles and bodies such as "Device offline", report PDFs, the weekly AI summary and server error messages). These still appear in
  English. The account language is already stored (`user.locale`), so the server can use it next.
- Reports exported as PDF are in English.
