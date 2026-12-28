# FamilyGuard admin panel

For staff only: platform health, accounts, families, plans and the account audit log.
A child's screen-time reports open only while the family owner has turned on **Support access** (24 hours), and every view is logged.
It cannot show location, camera or alerts, and cannot send commands to phones. Keep it that way.

## Run locally
1. Start the API with `CORS_ORIGINS` including `http://localhost:8082` (the run-local scripts do this).
2. Create your staff account, from `backend/`, with the same `DATABASE_URL` and `JWT_SECRET` as the API:
   `npm run admin:create -- you@example.com ADMIN`
3. `node admin-web/serve.mjs`, then open http://localhost:8082.

Sign-in is email and password. To also require a 6-digit authenticator code (recommended before real families use the app),
start the API with `ADMIN_TWO_STEP=on` and add the key that `admin:create` prints to an authenticator app.

Roles: `SUPPORT` can view and sign a person out everywhere. Only `ADMIN` can also suspend, restore and change plans.
Signing out ends the session on the server, and signing in somewhere else ends the older one. Five wrong sign-ins lock that email
for 15 minutes. `ADMIN` can also block and unblock websites on the shared internet-protection list.

Sessions last 30 minutes, or 12 hours with "Keep me signed in". Closing the tab ends them in that browser.

## Deploy
Serve `index.html`, `app.js`, `dataset.js`, `config.js`, `style.css`, `sw.js`, `manifest.webmanifest` and `icons/` from any static HTTPS host, set the API address in `config.js`,
and add the panel's origin to the API's `CORS_ORIGINS`.

## Install as an app
Open the panel over HTTPS (or `localhost`) and use the browser's **Install app** or **Add to Home Screen**.
Only the panel's own files are kept for offline use; signing in and all data still need the API.

## Who controls, plans and payments (ADMIN only)

- **Families → Who controls**: the adults on the account with their last sign-in, the children's phones, and the last 50 control actions with the app used and the IP address. An IP is a network address, not a map position. Actions recorded before this feature have no IP. Behind a reverse proxy, start the API with `TRUST_PROXY=1` or every row shows the proxy's address.
- **Plans**: change names, prices, currency and child limits.
- **Families → Record payment**: a record of money already received. Nothing is charged. It starts or extends the paid period; when that ends the family drops to the free limits. **Payments** shows totals and lets a mistake be cancelled.

## Lessons
Roles: `EDUCATION_ADMIN` adds material and questions, `CONTENT_REVIEWER` approves them, `ADMIN` does both. SUPPORT has no access.
PDF upload: at most 10 MB and 200 pages, text PDFs only (not scans). Page numbers are the PDF page positions.

Add lesson text for grades 1-12 (grades outside 5-8 appear to children once they have approved work) with the book name and page markers like `[page 12]`. It is split into passages that wait for review.
The learning tutor uses only approved passages and shows their source. Editing a passage sends it back to review.
Add only text you have permission to use.

**Skills and mistakes**: break a topic into small skills, say what each needs first, and list the usual mistakes with a pupil hint and parent advice. On **Questions**, **Label** says which mistake each wrong choice shows. Editing a skill or mistake sends the skill back to review; changing a question's choices or right answer clears its labels. After answering, a pupil reads the hint for each labelled wrong choice (only for approved skills), and practice starts with the skill they need next. When a child repeats a mistake, the parent sees it with your advice under **Learning progress**. This tab counts how often each mistake is chosen, as totals only.

## AI Educational Dataset Manager
**Classes**: make your own categories for each grade ("Biology videos", "Revision posters"), copy them to other grades, and add videos (MP4, WebM), audio (MP3, M4A), pictures or documents straight into one, in lesson order. Students see published material in their class library. The AI cannot watch a video: it learns only from the description or transcript you write.
Media files are saved on the API server in `MEDIA_DIR` (default `media/`). In production mount a persistent disk there and back it up with the database.
Upload books, examination papers, answer keys and question sheets (PDF, .docx, .xlsx, CSV, text, JPEG or PNG; 10 MB each, several at once).
`EDUCATION_ADMIN` uploads and corrects, `CONTENT_REVIEWER` approves and publishes, `ADMIN` does both.

- **Flow**: Uploaded → Needs review → Approved → Published → Archived (or Rejected). Students only ever see published material, and only when the usage rights are owned, licensed, open or public domain.
- **Answers**: an answer found inside a paper is shown as a suggestion. It is marked against students only after a reviewer confirms it or an answer key is applied. Without one the question is shown as "no verified answer" and not scored.
- **Versions**: upload a new version instead of changing published material. Any earlier approved version can be restored.
- **Without `ANTHROPIC_API_KEY`**: text PDFs, Word, Excel and CSV are still read, but scans and pictures cannot be, topics must be typed by hand, and tutor testing is off.
- **Model training**: nothing is trained automatically. "Export training data" (ADMIN) downloads published, verified questions from resources whose licence allows it, with no student data.
