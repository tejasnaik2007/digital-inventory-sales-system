# Aurion

Inventory, sales, and purchasing for one business per account, with a separate platform admin.

The web app is React, Vite, and Tailwind. The API is Node.js, Express, and MongoDB. Passwords are bcrypt. Sessions are HTTP-only cookies. Images go to Cloudinary. Mail goes through Nodemailer. Google sign-in is the authorization-code flow.

The previous Nexora POS app (FastAPI, SQLite or Cloudflare D1, vanilla JavaScript) is archived in `legacy/nexora-pos/`. It could not load bcrypt on Cloudflare's Python worker, and its catalog was shared across roles instead of scoped to a business. See `docs/IMPLEMENTATION_PLAN.md`.

## Run locally

```bash
npm install
cp server/.env.example server/.env
cp client/.env.example client/.env
npm run dev
```

Open http://localhost:5173. The API listens on `0.0.0.0:$PORT` (default 4000). Health: `GET /api/health`.

```bash
npm test
npm run lint
npm run build
ADMIN_EMAIL=admin@yourdomain.com ADMIN_PASSWORD='change-me-now' npm run seed:admin
```

## Docs

- [Setup](docs/SETUP.md) — Atlas, Google OAuth, SMTP, Cloudinary, Vercel, Render, cross-site cookies
- [API](docs/API.md)
- [Implementation plan](docs/IMPLEMENTATION_PLAN.md)

## What the owner still configures

These paths are implemented and covered with mocks. They were not called against live services here:

- `MONGODB_URI` for Atlas
- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_CALLBACK_URL`
- `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`
- `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`

`client/vercel.json` rewrites the SPA. `render.yaml` is the API service. Set `VITE_API_URL` on Vercel to the Render origin, and `CLIENT_URL` on Render to the Vercel origin, with `COOKIE_SAMESITE=none` and `COOKIE_SECURE=true`.
