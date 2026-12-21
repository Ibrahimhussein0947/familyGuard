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
Serve `index.html`, `app.js`, `config.js` and `style.css` from any static HTTPS host, set the API address in `config.js`,
and add the panel's origin to the API's `CORS_ORIGINS`.

## Who controls, plans and payments (ADMIN only)

- **Families → Who controls**: the adults on the account with their last sign-in, the children's phones, and the last 50 control actions with the app used and the IP address. An IP is a network address, not a map position. Actions recorded before this feature have no IP. Behind a reverse proxy, start the API with `TRUST_PROXY=1` or every row shows the proxy's address.
- **Plans**: change names, prices, currency and child limits.
- **Families → Record payment**: a record of money already received. Nothing is charged. It starts or extends the paid period; when that ends the family drops to the free limits. **Payments** shows totals and lets a mistake be cancelled.
