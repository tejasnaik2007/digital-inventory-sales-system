# Aurion implementation plan

Brand: **Aurion**. Inventory and sales for one business per account, with a separate platform admin.

## Inspection (completed)

The repository was **Nexora POS** (`nexora-pos`):

- FastAPI on Python 3.12, SQLite locally, Cloudflare D1 in production, optional Render service with a SQLite disk.
- Vanilla HTML/CSS/JS frontend served by the same process or by Cloudflare static assets.
- Auth was PBKDF2 plus a hand-rolled HMAC JWT because Cloudflare's Python worker cannot load bcrypt. Google sign-in posted a client ID token to `POST /api/auth/google` and checked Google's tokeninfo endpoint. There was no password reset, no email delivery, and no image host.
- Data was a single shared catalog (products, customers, sales) with cashier/manager/admin roles. Records were not scoped to a tenant, so it cannot isolate one business from another.
- Tests covered Google sign-in only (`legacy/nexora-pos/tests/test_google_auth.py`).

That stack cannot meet the requested runtime. bcrypt, Mongoose, Nodemailer, the Cloudinary SDK, and a React SPA on Vercel are the target, and tenant isolation needs a new data model. The old tree is preserved at `legacy/nexora-pos/`. Business ideas that were reimplemented: stock movements, sale totals (discount and tax), purchase receipt, invoices, reports, and role checks. They are not a line-by-line port.

## Checklist

- [x] Inspect the existing app and record why it is being replaced
- [x] Express API, Mongoose models, owner scoping on every business query
- [x] Register, login, logout, refresh, forgot/reset password, Google OAuth code flow
- [x] Products, stock adjustment, CSV import/export, image upload hook
- [x] Sales with transactions, oversell prevention, idempotency, cancellation restoring stock
- [x] Purchases, suppliers, customers, reports, dashboard aggregations, admin APIs
- [x] API tests on a MongoDB replica set (transactions exercised)
- [x] React client: landing, auth, dashboard, inventory, sales, purchases, customers, reports, settings, admin
- [x] Frontend tests and production build
- [x] README, API docs, Atlas / Google / SMTP / Cloudinary / Vercel / Render instructions
- [x] Screenshots (desktop and mobile) captured against a local replica set

## Test report

Commands run on this branch:

- [x] Cloudflare Worker `aurion-inventory` with D1 binding `DB` (`aurion-inventory-db`) as the primary deploy. Express + MongoDB remains for Vercel + Render.
- `npm test` — server 9 passed, worker 5 passed (local D1), client 3 passed
- `npm run lint` — exit 0. Client ESLint reports 10 `react-hooks/exhaustive-deps` warnings (fetch effects omit a stable toast callback and inline loaders). No errors. Nothing was disabled to hide a failure. `react-hooks/set-state-in-effect` is off because it flags ordinary fetch-then-setState.
- `npm run build` — Vite client build succeeded. Server `node --check` succeeded. Vite warns that the JS chunk is over 500 kB.

Not exercised against live services: Google OAuth consent, SMTP delivery, Cloudinary upload. Those use mocks or return a clear not-configured error.

## Still required from the owner

Google OAuth, SMTP, Cloudinary, and MongoDB Atlas credentials are not in this environment. The code paths are implemented and covered with mocks. They are not claimed to work against live providers until those env vars are set.
