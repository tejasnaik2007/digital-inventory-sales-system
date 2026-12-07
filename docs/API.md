# Aurion API

Base URL: `http://localhost:4000` locally, or the Render service URL in production.

Browser clients send `X-Aurion-Request: 1` on every call except GET, and `credentials: include` so the HTTP-only cookies travel. A bearer access token is also accepted (`Authorization: Bearer`).

Success responses look like `{ "success": true, "data": ..., "meta": { "page", "limit", "total", "pages" } }`. Failures look like `{ "success": false, "message": "...", "errors": [{ "field", "message" }], "code": "..." }`. Stack traces are never returned.

Business routes require an owner session. Every query is filtered by that owner. A missing record in another account is a 404.

## Auth

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/health` | Process uptime and database ping |
| GET | `/api/auth/config` | `{ googleEnabled }` only. No secrets |
| POST | `/api/auth/register` | Name, email, phone, password, confirmPassword |
| POST | `/api/auth/login` | Email, password, rememberMe. Rejects admin accounts |
| POST | `/api/auth/logout` | Clears cookies and the refresh token |
| POST | `/api/auth/refresh` | Rotates the refresh cookie |
| GET | `/api/auth/me` | Current user |
| POST | `/api/auth/forgot-password` | Always the same message. Reset link expires in 30 minutes |
| POST | `/api/auth/reset-password` | Token, password, confirmPassword. Token is single use |
| GET | `/api/auth/google` | Redirects to Google's consent screen |
| GET | `/api/auth/google/callback` | Creates or links the user, then redirects to the app |
| POST | `/api/contact` | Landing contact form |

## Catalog

`GET/POST /api/categories`, `PUT/DELETE /api/categories/:id`

`GET /api/products` with `q`, `stock` (`in|low|out`), `sort`, `order`, `page`, `limit`, `category`, `supplier`

`POST /api/products`, `GET/PUT/DELETE /api/products/:id`

`POST /api/products/:id/image`, `DELETE /api/products/:id/image`

`POST /api/products/:id/stock` body `{ mode: increase|decrease|set, quantity, reason }`

`GET /api/products/:id/movements`, `GET /api/inventory/movements`, `GET /api/inventory/alerts`

`GET /api/products/export`, `POST /api/products/import` (multipart field `file`)

Deleting a product that already appears on a sale or purchase archives it.

## Commerce

`GET/POST /api/sales`, `GET /api/sales/:id`, `POST /api/sales/:id/cancel`, `GET /api/sales/:id/invoice.pdf`, `GET /api/sales-export`

Sale body: `customerId`, `items[{ productId, qty }]`, `discountType` (`fixed|percent`), `discountValue`, `taxRate`, `paymentMethod` (`cash|card|transfer|upi|other`), `paymentStatus` (`paid|partial|unpaid`), `amountPaid`, `notes`, `idempotencyKey`.

Stock is decremented with a conditional update inside a MongoDB transaction when the server is a replica set (Atlas is). A retry with the same idempotency key returns the original sale and does not deduct again. Cancellation restores stock once.

`GET/POST /api/purchases`, `GET /api/purchases/:id`, `POST /api/purchases/:id/receive`

Purchase body: `supplierId`, `items[{ productId, qty, cost }]`, `receiveNow`, `notes`, `idempotencyKey`. Receiving is allowed only while status is `ordered`.

## People

`GET/POST /api/suppliers`, `PUT/DELETE /api/suppliers/:id`, `GET /api/suppliers/:id/report`

`GET/POST /api/customers`, `GET/PUT/DELETE /api/customers/:id`

`DELETE /api/customers/:id` returns 409 `CUSTOMER_HAS_SALES` when the customer has sales. `?soft=true` archives them instead.

## Insights and settings

`GET /api/dashboard?range=7d|30d|12m`

`GET /api/reports/:kind?period=daily|weekly|monthly|annual` where kind is `sales`, `profit`, `revenue`, `inventory`, `purchases`, `movements`, or `bestsellers`

`GET /api/reports/:kind/export?format=csv|pdf`

`GET /api/notifications`, `POST /api/notifications/read-all`, `POST /api/notifications/:id/read`

`GET /api/activity`, `GET /api/search?q=`

`GET /api/settings`, `PUT /api/settings/profile`, `PUT /api/settings/password`, `PUT /api/settings/business`, `PUT /api/settings/preferences`, `POST /api/settings/logo`, `DELETE /api/settings/logo`

## Admin

Ordinary sessions receive 403. Admin login is separate and does not accept owner passwords as an admin session.

`POST /api/admin/login`, `POST /api/admin/logout`, `GET /api/admin/me`

`GET /api/admin/stats`, `GET /api/admin/users`, `PATCH /api/admin/users/:id` (`status`, `role`)

`GET /api/admin/audit`, `GET /api/admin/categories`, `PATCH /api/admin/categories/:id` (`isActive`)

`GET /api/admin/monitoring`

The initial admin is created with `npm run seed:admin` from `ADMIN_EMAIL` and `ADMIN_PASSWORD`. The script will not promote an existing business account.
