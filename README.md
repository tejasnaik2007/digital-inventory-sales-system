# Nexora POS

Digital inventory and sales management for a multi-store retailer. The desk is a FastAPI service. The screens are HTML, CSS, and JavaScript. The books live in SQL: SQLite when you run Python locally, Cloudflare D1 when the same app is deployed as a Python Worker.

## Demo login

| Role | Email | Password |
| --- | --- | --- |
| Admin | admin@demo.com | Admin@123 |
| Manager | manager@demo.com | Manager@123 |
| Cashier | cashier@demo.com | Cashier@123 |

New registrations become cashiers. An admin can change roles on the Users page. The login screen shows the admin account so a demo can be opened quickly. Remove that card before a public launch.

## Features

- Sign in, register, and sign out. Passwords are hashed with PBKDF2. Sessions are signed JWTs.
- Role checks for admin, manager, and cashier on both the screens and the API.
- Dashboard with live totals, a sales and purchase chart (1D through 1Y), customer mix, top sellers, low stock, and recent tickets.
- Products, categories, subcategories, brands, and units.
- Barcode and QR labels, generated in the browser and printable.
- Shared warehouse stock, adjustments, low-stock and expiry alerts.
- Suppliers, customers, purchases, and purchase returns.
- POS: cart, discount, tax, cash, card, UPI, or credit, plus a printable receipt.
- Sales returns that put quantity back on the shelf.
- Expenses.
- Sales, purchase, inventory, and profit reports with CSV and PDF export.
- Header search across products, customers, suppliers, and tickets.
- Activity log and store settings (name, currency, tax, receipt footer).
- Light and dark themes.

Demo data is a year of Freshmart and Harbor Outlet trade, with low-stock and expired products, so the dashboard is full on first launch. If the machine date is outside that history and the current year has no sales, the dashboard anchors itself to the latest sale so the charts still have something to show.

Stock is one warehouse shared by both stores. The store switcher filters sales, purchases, and expenses. It does not split quantity per store.

## Project layout

```
backend/           FastAPI app, auth, SQL access, Cloudflare entry
frontend/          HTML, CSS, and JavaScript
database/schema.sql
database/seed.sql
database/migrations/   D1 migrations (schema, then seed)
wrangler.jsonc     Cloudflare Worker + static assets + D1
render.yaml        Optional Render service
```

## Run locally with Python

This is the path used to verify the app.

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python -m uvicorn backend.main:app --host 0.0.0.0 --port 8741
```

Open [http://127.0.0.1:8741/login](http://127.0.0.1:8741/login).

The process creates `data/nexora.db` from `database/schema.sql` and loads `database/seed.sql` when the users table is empty. Delete that file to load the demo again.

`SECRET_KEY` defaults to a development value. Set it in the environment before you share a server. `DATABASE_URL` can point the file somewhere else, for example `sqlite:////var/data/nexora.db`.

Regenerate the demo SQL (optional):

```bash
python database/generate_seed.py
```

## Deploy on Cloudflare

The Worker runs FastAPI (`backend/worker.py`) and serves `frontend/` as static assets. API routes stay on the Worker. D1 is the database. Python Workers are still an open beta, so the config sets the `python_workers` compatibility flag.

1. Install Wrangler and log in:

   ```bash
   npm install
   npx wrangler login
   ```

2. Create the D1 database and paste the printed id into `database_id` in `wrangler.jsonc`:

   ```bash
   npx wrangler d1 create nexora-pos
   ```

3. Apply the schema and seed:

   ```bash
   npm run db:remote
   ```

   For a local Worker preview, use `npm run db:local` first.

4. Set a real signing key (do not ship the development default):

   ```bash
   npx wrangler secret put SECRET_KEY
   ```

5. Deploy:

   ```bash
   npm run deploy
   ```

Local Worker preview, after the local migration:

```bash
cp .dev.vars.example .dev.vars
npm run dev
```

Cloudflare's current FastAPI guide also documents `uv run pywrangler dev`. Use that if `wrangler dev` asks for the Python toolchain (`workers-py` and `workers-runtime-sdk` are listed in `pyproject.toml`). The plain Python command above does not need Wrangler.

### Cloudflare caveats

- Replace the placeholder `database_id` before the first remote deploy. `wrangler d1 create` prints the real id.
- Login hashing uses PBKDF2 (50,000 rounds) instead of bcrypt so the Worker does not need a native module. A sign-in does a bit of CPU work.
- Barcodes and QR codes are drawn in the browser. PDF export is a small writer in `backend/pdf.py`. Both avoid packages that Cloudflare's Python runtime cannot load.
- D1 applies each migration once. To reseed, create a fresh database or write a new migration. Do not expect the Python process to seed D1 on boot.
- The seed file is a few hundred kilobytes of inserts. If a remote migration rejects the file for size, split `database/migrations/0002_seed.sql` into smaller numbered files.
- Set `SECRET_KEY` with `wrangler secret put` before anyone but you can reach the deployment. The login page also prints the demo password.

## Optional Render deploy

`render.yaml` builds the same Python app with uvicorn and stores SQLite on a disk at `/var/data`. Disks are not on Render's free plan. Without the disk, the database is wiped on every deploy. Cloudflare D1 is the setup this project is written for. A health check is `GET /api/health`.

## Roles

- **Cashier:** dashboard, catalog lookup, POS, sales, sale returns, customers.
- **Manager:** cashier access, plus products, stock, purchasing, expenses, reports, and the activity log.
- **Admin:** manager access, plus users and settings.

## Custom-named Pages URL (optional)

`pages/_worker.js` is a small Cloudflare Pages worker. Deploy `frontend/` plus that file as a Pages project (for example `digital-inventory-sales-system`) and add a service binding named `API` that points at the `nexora-pos` Worker. The Pages site then serves the screens and forwards `/api/*` to the Python backend, so the public link is `https://<project>.pages.dev` instead of the account's workers.dev address.

## GitHub Pages frontend

The `gh-pages` branch holds the built frontend and is published at https://tejasnaik2007.github.io/digital-inventory-sales-system/. `scripts/build_github_pages.sh` builds it from `frontend/` and writes `config.js` so the screens call the Cloudflare Worker API (`API_BASE`). The Worker allows that origin through CORS (`CORS_ORIGINS` env var, default `https://tejasnaik2007.github.io`). All frontend paths are relative so the site works under the repo sub-path.

## Sign in with Google

The login page shows a Google button when a client id is set. Set `GOOGLE_CLIENT_ID` as a Worker variable (`wrangler.jsonc` `vars`, or the upload script), or `window.GOOGLE_CLIENT_ID` in `frontend/config.js`. The page also asks `GET /api/auth/config`, so the Worker variable alone is enough. With no id the button stays hidden and email/password sign-in is unchanged.

`POST /api/auth/google` takes `{credential}`, has Google validate the ID token (tokeninfo), then checks audience, issuer, expiry and a verified email. It finds the user by email or creates one: emails in `ADMIN_EMAILS` (default `tejasnaik674@gmail.com`) become admin, everyone else a cashier. The session token is the same one email/password login issues. Run `database/migrations/0003_google_auth.sql` on existing D1 databases (adds `auth_provider` and `google_sub`).

In the Google Cloud console create an OAuth client of type "Web application" and add these Authorized JavaScript origins: `https://tejasnaik2007.github.io`, `https://digital-inventory-sales-system.pages.dev`, `https://nexora-pos.indian-festivals.workers.dev`.

Tests: `pytest tests` (Google's token check is mocked).
