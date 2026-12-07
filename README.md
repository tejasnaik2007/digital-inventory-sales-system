# Aurion

Inventory, sales, and purchasing for a single business, with a separate platform admin.

The API is Node.js, Express, and MongoDB. The web app is React and Vite. The previous Nexora POS Python/Cloudflare app is archived in `legacy/nexora-pos/` because the target stack is bcrypt, Mongoose, a React SPA, Vercel, and Render. See `docs/IMPLEMENTATION_PLAN.md`.

## Local API

```bash
npm install
cp server/.env.example server/.env
# Set MONGODB_URI to MongoDB Atlas or a local replica set
npm run dev -w server
```

The API listens on `0.0.0.0:$PORT` (default 4000). Health check: `GET /api/health`.

```bash
npm test -w server
npm run lint -w server
```

Create the first admin (values come only from the environment):

```bash
ADMIN_EMAIL=admin@yourdomain.com ADMIN_PASSWORD='your-strong-password' npm run seed:admin
```

Google OAuth, SMTP, and Cloudinary stay inactive until their env vars are set. Password reset tests use Nodemailer's JSON transport. Image upload tests use a mock uploader.
