# Firebase: what it can and cannot host for FamilyGuard

Status: **written, never run.** There is no Firebase login in the place this was written, so nothing has been deployed.

## What Firebase is used for

| Piece | Firebase product | Status |
|---|---|---|
| Landing page (`website/`) | **Hosting** | Config in `firebase.json`; deploy steps below |
| Push notifications | **Cloud Messaging (FCM)** | Backend and child app are wired; see `FLY-IO.md` "Firebase push" |
| Sign in with Google | Google Cloud OAuth client (same project) | See `documentation/api/PHASE-13-GOOGLE-LANGUAGES.md` |
| The API and database | **Not Firebase** | See below |

## Deploy the landing page to Firebase Hosting

You need a Google account and Node.js. Run in the repository root.

1. `npm install -g firebase-tools`
2. `firebase login`
3. Create a project at https://console.firebase.google.com (or use the one you will use for push), and put its **project id** in
   `.firebaserc` in place of `your-firebase-project-id`.
4. Fill in the placeholders in `website/index.html` first: `[your-email]`, `[Company name, address]` and the Privacy and Terms links
   (those need a lawyer's review of `documentation/launch/`). Do not put the page in front of real parents with placeholders in it.
5. `firebase deploy --only hosting`
6. The page appears at `https://<project-id>.web.app`. For your own domain use Hosting, "Add custom domain", and follow the DNS steps.

## Why the API is not on Firebase

- **Cloud Functions** start and stop copies as needed. This API needs **exactly one** always-running copy, because its scheduled jobs
  (command expiry, retention, weekly summaries) run inside the process. Two copies run every job twice.
- **Firebase Hosting** serves files only; it cannot run the API.
- **Firestore / Realtime Database** are not what the code uses: it needs PostgreSQL 16 through Prisma.

The one Google option that fits is **Cloud Run** (Firebase Hosting can forward `/v1/**` to it), with:
- minimum instances **1** and maximum instances **1**, CPU always allocated (otherwise the timers pause between requests);
- Cloud SQL for PostgreSQL 16, connected through a private connection;
- the same secrets as `FLY-IO.md`, kept in Secret Manager;
- the `migrate` image run as a Cloud Run job before each release.

It costs more than a small always-on machine elsewhere and has more setup. **No Cloud Run configuration has been written.** If you want
all-Google hosting, ask for it and it will be added; otherwise use `FLY-IO.md` for the API and Firebase for the landing page and push.
