# Cloudflare (primary deployment)

The production target is one Worker, `aurion-inventory`, on one hostname. It serves the built React app as static assets and the API under `/api`. Data lives in D1 (`aurion-inventory-db`, binding `DB`). Cookies are `SameSite=Lax` because the browser and the API share that hostname.

The Express + MongoDB app under `server/` is still there for a Vercel + Render split. It is not what `wrangler deploy` ships.

## Passwords and tokens

Workers cannot load the native `bcrypt` module. The Worker uses **bcryptjs** (pure JavaScript, same `$2b$` hashes) with 12 rounds unless `BCRYPT_ROUNDS` is set. JWTs are signed with **jose** (Web Crypto, HS256). The Express server still uses native bcrypt and jsonwebtoken; the two databases are not shared.

## Migrations

Apply these in order. Wrangler reads `migrations/`:

- `migrations/0001_init.sql` — users, refresh tokens, password resets, categories, suppliers, customers, products, counters, sales, sale items, purchases, purchase items, inventory transactions, notifications, audit logs, inquiries
- `migrations/0002_batch_guard.sql` — `batch_guard`, used so a conditional stock update that matches nothing fails the `DB.batch()` transaction

D1 has no interactive `BEGIN`/`COMMIT`. A sale, a cancellation, and a purchase receipt each run as one `DB.batch()`. Stock changes are `UPDATE ... SET stock_qty = stock_qty ± ? WHERE id = ? AND owner_id = ? AND stock_qty >= ?`. If that matches zero rows, the batch inserts `ok = 0` into `batch_guard`, the `CHECK (ok = 1)` fails, and D1 rolls the whole batch back. Idempotency keys are unique per owner, so a retried sale does not deduct twice.

Every business query includes `owner_id`. An id from another account is a 404.

## Bindings

| Name | Kind | Value |
| --- | --- | --- |
| `DB` | D1 | database name `aurion-inventory-db` |
| `ASSETS` | static assets | `client/dist`, SPA fallback |

`wrangler.jsonc` ships with `database_id` `00000000-0000-0000-0000-000000000000`. Replace that with the id from `wrangler d1 create aurion-inventory-db` (or the D1 API) before a real deploy. The dry run does not create the database.

## Secrets

Set these with `wrangler secret put` or the Workers API. Do not commit them.

Required:

- `JWT_ACCESS_SECRET`
- `JWT_REFRESH_SECRET`
- `SETUP_TOKEN` — gates `POST /api/setup`

Optional. If they are missing the Worker still boots. The feature returns a clear "not configured" response instead of throwing at startup:

- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` — HTTPS authorization-code flow. Redirect URI is `https://<your-worker-host>/api/auth/google/callback`. Also allow that origin as a JavaScript origin.
- `SMTP_HOST` (and `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` if you add a mail path later). This Worker does not open raw SMTP sockets. Forgot-password returns **503** `Email delivery is not configured` when `SMTP_HOST` is empty, and **503** `Email delivery is not available on the Cloudflare runtime` when it is set. The Express/Render process is the one that sends mail with Nodemailer.
- `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, optional `CLOUDINARY_FOLDER`. Without them, image upload returns **503** `Image upload is not configured`. With them, the Worker uploads over HTTPS (SHA-1 signature). That path was not called against a live Cloudinary account here.
- `CLIENT_URL` — only if a second origin must call the API. Same-origin deploys can leave it empty.
- `BCRYPT_ROUNDS` — optional, 4–12, default 12.

## First admin

`POST /api/setup` with header `X-Setup-Token: <SETUP_TOKEN>` and JSON `{ "name", "email", "password", "phone" }`.

- Missing `SETUP_TOKEN` on the Worker: 503 `Setup is not configured`
- Wrong token: 401
- An admin already exists: 409 `Setup is already complete` and no second admin is created

There is no interactive shell on the Worker. This endpoint is the seed path. `npm run seed:admin` remains the Mongo/Render seed.

## Build and deploy

From the repo root, with dependencies installed:

```bash
npm run build -w client
npx wrangler d1 migrations apply aurion-inventory-db --local
npx wrangler dev
npx wrangler d1 migrations apply aurion-inventory-db --remote
npx wrangler deploy
```

`npm run build -w client` writes the SPA to `client/dist` (Vite production mode, `VITE_API_URL` empty so the browser calls `/api` on the same host). `client/vercel.json` and `render.yaml` are unchanged for the split deploy.

Package a Worker upload without deploying:

```bash
npm run build -w client
npx wrangler deploy --dry-run --outdir dist-worker
```

`dist-worker/` then contains the bundled Worker (`index.js` plus source map) and `dist-worker/assets/` with the SPA. Wrangler also prints the asset manifest. Create the D1 database, put its id in `wrangler.jsonc`, apply the two migration files, set the secrets, then upload that bundle through the API or `wrangler deploy`.
