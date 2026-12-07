"""REST API for inventory, POS, purchasing, and reports."""

from __future__ import annotations

import re
from datetime import datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field

from backend import cache
from backend import password_reset
from backend.google_auth import GoogleAuthError, admin_emails, google_client_id, verify_google_credential
from backend.deps import current_user, get_db, require_roles, secret_key
from backend.security import create_token, hash_password, verify_password
from backend.services import (
    PRODUCT_COLUMNS,
    build_dashboard,
    build_report,
    business_today,
    decorate_product,
    load_settings,
    log_activity,
    report_csv,
    report_pdf,
    scalar,
    visible_product,
)
from backend.utils import clean_email, day_end, day_start, format_inr, like, money, now_str, page_window, parse_day, today_str

router = APIRouter(prefix="/api")
MANAGERS = ("admin", "manager")
STAFF = ("admin", "manager", "cashier")


class LoginIn(BaseModel):
    email: str
    password: str
    remember: bool = False


class RegisterIn(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    email: str
    password: str


class ProductIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    sku: str | None = None
    barcode: str | None = None
    category_id: int | None = None
    subcategory_id: int | None = None
    brand_id: int | None = None
    unit_id: int | None = None
    description: str = ""
    price: float = Field(ge=0)
    cost: float = Field(ge=0)
    stock: float = Field(ge=0, default=0)
    min_stock: float = Field(ge=0, default=0)
    expiry_date: str | None = None


class NameIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    description: str = ""


class SubcategoryIn(BaseModel):
    category_id: int
    name: str = Field(min_length=1, max_length=80)


class BrandIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)


class UnitIn(BaseModel):
    name: str = Field(min_length=1, max_length=40)
    short_name: str = Field(min_length=1, max_length=12)


class PartyIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    company: str = ""
    email: str = ""
    phone: str = ""
    address: str = ""


class LineIn(BaseModel):
    product_id: int
    qty: float = Field(gt=0)
    cost: float | None = Field(default=None, ge=0)


class PurchaseIn(BaseModel):
    supplier_id: int
    store_id: int = 1
    notes: str = ""
    items: list[LineIn] = Field(min_length=1)


class SaleIn(BaseModel):
    customer_id: int | None = None
    store_id: int = 1
    items: list[LineIn] = Field(min_length=1)
    discount_type: str = "fixed"
    discount_value: float = 0
    tax_rate: float | None = None
    payment_method: str
    amount_paid: float | None = None
    notes: str = ""


class ReturnItemIn(BaseModel):
    sale_item_id: int | None = None
    product_id: int | None = None
    qty: float = Field(gt=0)


class SaleReturnIn(BaseModel):
    sale_id: int
    reason: str = ""
    items: list[ReturnItemIn] = Field(min_length=1)


class PurchaseReturnIn(BaseModel):
    purchase_id: int
    reason: str = ""
    items: list[ReturnItemIn] = Field(min_length=1)


class AdjustmentIn(BaseModel):
    product_id: int
    qty_change: float
    reason: str = Field(min_length=3, max_length=180)


class ExpenseIn(BaseModel):
    category: str = Field(min_length=2, max_length=40)
    amount: float = Field(gt=0)
    spent_at: str | None = None
    description: str = ""
    store_id: int = 1


class UserIn(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    email: str
    password: str | None = None
    role: str = "cashier"
    phone: str = ""
    active: bool = True


class GoogleIn(BaseModel):
    credential: str = Field(min_length=1, max_length=4096)
    remember: bool = False


class SettingsIn(BaseModel):
    company_name: str | None = None
    legal_name: str | None = None
    address: str | None = None
    phone: str | None = None
    email: str | None = None
    currency: str | None = None
    currency_symbol: str | None = None
    tax_rate: float | None = None
    receipt_footer: str | None = None


def check_password(password: str):
    if password is None or len(password) < 8 or len(password.encode()) > 72:
        raise HTTPException(status_code=400, detail="Use 8 to 72 characters, with a letter and a number")
    if not re.search(r"[A-Za-z]", password) or not re.search(r"\d", password):
        raise HTTPException(status_code=400, detail="Password needs a letter and a number")


def parse_email(value: str) -> str:
    try:
        return clean_email(value)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


def check_expiry(value: str | None):
    if not value:
        return None
    try:
        datetime.strptime(value, "%Y-%m-%d")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Use a YYYY-MM-DD expiry date") from exc
    return value


async def next_reference(db, table: str, prefix: str) -> str:
    row = await db.query_one(f"SELECT COALESCE(MAX(id), 0) + 1 AS n FROM {table}")
    return f"{prefix}-{10000 + int(row['n'])}"


async def unique_insert(db, sql, params, message):
    try:
        return await db.insert(sql, params)
    except Exception as exc:
        if "unique" in str(exc).lower():
            raise HTTPException(status_code=409, detail=message) from exc
        raise


def public_user(user: dict) -> dict:
    return {key: user[key] for key in ("id", "name", "email", "role", "phone", "active", "created_at")}


async def compensate(db, statements):
    if not getattr(db, "autocommit", False):
        return
    for sql, params in reversed(statements):
        try:
            await db.execute(sql, params)
        except Exception:
            pass


@router.get("/health")
async def health(db=Depends(get_db)):
    await db.query_one("SELECT 1 AS ok")
    return {"status": "ok"}


@router.post("/auth/login")
async def login(payload: LoginIn, request: Request, db=Depends(get_db)):
    email = parse_email(payload.email)
    user = await db.query_one("SELECT * FROM users WHERE email = ?", (email,))
    if not user or not await verify_password(payload.password, user["password_hash"]):
        raise HTTPException(status_code=401, detail="Email or password is incorrect")
    if not user["active"]:
        raise HTTPException(status_code=403, detail="This account is inactive")
    token = create_token(user, secret_key(request), hours=24 * 14 if payload.remember else 12)
    await log_activity(db, user["id"], "login", "session", user["id"], "Signed in")
    return {"token": token, "user": public_user(user)}


@router.get("/auth/config")
async def auth_config(request: Request):
    """Public sign-in options for the login page."""
    return {"google_client_id": google_client_id(request.scope.get("env"))}


@router.post("/auth/google")
async def google_login(payload: GoogleIn, request: Request, db=Depends(get_db)):
    env = request.scope.get("env")
    try:
        profile = await verify_google_credential(payload.credential, google_client_id(env))
    except GoogleAuthError as exc:
        raise HTTPException(status_code=exc.status, detail=str(exc)) from exc
    email = profile["email"]
    user = await db.query_one("SELECT * FROM users WHERE email = ?", (email,))
    if user:
        if user.get("google_sub") and user["google_sub"] != profile["sub"]:
            raise HTTPException(status_code=403, detail="This email is linked to a different Google account")
        if not user["active"]:
            raise HTTPException(status_code=403, detail="This account is inactive")
        if not user.get("google_sub"):
            await db.execute("UPDATE users SET google_sub = ? WHERE id = ?", (profile["sub"], user["id"]))
        action, note = "login", "Signed in with Google"
    else:
        role = "admin" if email in admin_emails(env) else "cashier"
        user_id = await unique_insert(
            db,
            "INSERT INTO users (name, email, password_hash, role, phone, active, created_at, auth_provider, google_sub) "
            "VALUES (?, ?, ?, ?, '', 1, ?, 'google', ?)",
            (profile["name"], email, "google-sign-in", role, now_str(), profile["sub"]),
            "An account with that email already exists",
        )
        user = await db.query_one("SELECT * FROM users WHERE id = ?", (user_id,))
        action, note = "register", f"Created a {role} account with Google"
    await log_activity(db, user["id"], action, "session" if action == "login" else "user", user["id"], note)
    token = create_token(user, secret_key(request), hours=24 * 14 if payload.remember else 12)
    return {"token": token, "user": public_user(user)}


@router.post("/auth/register")
async def register(payload: RegisterIn, request: Request, db=Depends(get_db)):
    check_password(payload.password)
    email = parse_email(payload.email)
    user_id = await unique_insert(
        db,
        "INSERT INTO users (name, email, password_hash, role, phone, active, created_at) VALUES (?, ?, ?, 'cashier', '', 1, ?)",
        (payload.name.strip(), email, await hash_password(payload.password), now_str()),
        "An account with that email already exists",
    )
    user = await db.query_one("SELECT * FROM users WHERE id = ?", (user_id,))
    await log_activity(db, user_id, "register", "user", user_id, "Created a cashier account")
    token = create_token(user, secret_key(request), hours=12)
    return {"token": token, "user": public_user(user)}


class ForgotIn(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    origin: str = Field(default="", max_length=300)


class ResetIn(BaseModel):
    token: str = Field(min_length=1, max_length=200)
    password: str


@router.post("/auth/forgot")
async def forgot_password(payload: ForgotIn, request: Request, db=Depends(get_db)):
    try:
        email = clean_email(payload.email)
    except ValueError:
        # Same answer for malformed emails, so nothing is revealed.
        return {"ok": True, "message": password_reset.GENERIC_MESSAGE}
    return await password_reset.request_reset(db, request, email, payload.origin)


@router.get("/auth/reset/check")
async def check_reset_token(token: str = "", db=Depends(get_db)):
    """Lets reset.html show 'expired' before the user types a new password."""
    try:
        row = await db.query_one(
            "SELECT expires_at, used_at FROM password_resets WHERE token_hash = ?",
            (password_reset.hash_token(token.strip()),),
        )
    except Exception:
        return {"valid": False, "reason": "unavailable"}
    if not token or not row:
        return {"valid": False, "reason": "invalid"}
    if row["used_at"]:
        return {"valid": False, "reason": "used"}
    if str(row["expires_at"]) < now_str():
        return {"valid": False, "reason": "expired"}
    return {"valid": True}


@router.post("/auth/reset")
async def reset_password(payload: ResetIn, db=Depends(get_db)):
    check_password(payload.password)
    try:
        return await password_reset.reset_password(db, payload.token, payload.password)
    except password_reset.ResetError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


DEMO_EMAIL = "admin@demo.com"


@router.post("/auth/demo")
async def demo_login(request: Request, db=Depends(get_db)):
    """Sign in to the shared demo admin account without typing credentials."""
    user = await db.query_one("SELECT * FROM users WHERE email = ?", (DEMO_EMAIL,))
    if not user or not user["active"]:
        raise HTTPException(status_code=404, detail="The demo account isn't available right now")
    token = create_token(user, secret_key(request), hours=12)
    try:
        await log_activity(db, user["id"], "login", "session", user["id"], "Signed in with the demo account")
    except Exception:
        pass
    return {"token": token, "user": public_user(user)}


@router.post("/auth/logout")
async def logout(user=Depends(current_user), db=Depends(get_db)):
    await log_activity(db, user["id"], "logout", "session", user["id"], "Signed out")
    return {"ok": True}


@router.get("/auth/me")
async def me(user=Depends(current_user)):
    return public_user(user)


def browser_cache(response: Response, seconds: int = 60):
    """Let the browser reuse a read-heavy response for a minute (per sign-in token)."""
    response.headers["Cache-Control"] = f"private, max-age={seconds}"
    response.headers["Vary"] = "Authorization"


@router.get("/bootstrap")
async def bootstrap(response: Response, user=Depends(current_user), db=Depends(get_db)):
    shared = cache.get(("bootstrap",))
    if shared is None:
        today = (await business_today(db)).isoformat()
        low = await scalar(db, "SELECT COUNT(*) FROM products WHERE active = 1 AND min_stock > 0 AND stock <= min_stock")
        expired = await scalar(
            db,
            "SELECT COUNT(*) FROM products WHERE active = 1 AND expiry_date IS NOT NULL AND expiry_date < ?",
            (today,),
        )
        shared = cache.put(
            ("bootstrap",),
            {
                "settings": await load_settings(db),
                "stores": await db.query("SELECT * FROM stores WHERE active = 1 ORDER BY id"),
                "alerts": {"low": int(low), "expired": int(expired)},
            },
        )
    browser_cache(response, 30)
    return {"user": public_user(user), **shared}


@router.get("/stores")
async def stores(user=Depends(current_user), db=Depends(get_db)):
    return {"items": await db.query("SELECT * FROM stores WHERE active = 1 ORDER BY id")}


@router.get("/search")
async def search(q: str = "", user=Depends(current_user), db=Depends(get_db)):
    term = q.strip()
    if len(term) < 1:
        return {"results": []}
    pattern = like(term)
    results = []
    for row in await db.query(
        "SELECT id, name, sku FROM products WHERE active = 1 AND "
        "(LOWER(name) LIKE ? ESCAPE '\\' OR LOWER(sku) LIKE ? ESCAPE '\\' OR LOWER(barcode) LIKE ? ESCAPE '\\') "
        "ORDER BY name LIMIT 6",
        (pattern, pattern, pattern),
    ):
        results.append({"type": "product", "id": row["id"], "title": row["name"], "subtitle": row["sku"]})
    for row in await db.query(
        "SELECT id, name, phone FROM customers WHERE active = 1 AND "
        "(LOWER(name) LIKE ? ESCAPE '\\' OR LOWER(email) LIKE ? ESCAPE '\\' OR phone LIKE ?) LIMIT 5",
        (pattern, pattern, pattern),
    ):
        results.append({"type": "customer", "id": row["id"], "title": row["name"], "subtitle": row["phone"]})
    if user["role"] != "cashier":
        for row in await db.query(
            "SELECT id, name, company FROM suppliers WHERE active = 1 AND "
            "(LOWER(name) LIKE ? ESCAPE '\\' OR LOWER(company) LIKE ? ESCAPE '\\') LIMIT 4",
            (pattern, pattern),
        ):
            results.append({"type": "supplier", "id": row["id"], "title": row["name"], "subtitle": row["company"]})
    for row in await db.query(
        "SELECT id, reference, total, sold_at FROM sales WHERE LOWER(reference) LIKE ? ESCAPE '\\' "
        "ORDER BY sold_at DESC LIMIT 5",
        (pattern,),
    ):
        results.append(
            {"type": "sale", "id": row["id"], "title": row["reference"], "subtitle": f"₹{format_inr(row['total'])}"}
        )
    return {"results": results}


@router.get("/dashboard")
async def dashboard(
    response: Response, range: str = "1y", store_id: int | None = None, user=Depends(current_user), db=Depends(get_db)
):
    key = ("dashboard", range, store_id)
    data = cache.get(key)
    if data is None:
        today = await business_today(db)
        data = cache.put(key, await build_dashboard(db, range, store_id, today))
    browser_cache(response)
    return data


@router.get("/products")
async def list_products(
    q: str = "",
    category_id: str | None = None,
    brand_id: str | None = None,
    status: str = "",
    page: int = 1,
    page_size: int = 20,
    user=Depends(current_user),
    db=Depends(get_db),
):
    today = (await business_today(db)).isoformat()
    clauses = ["p.active = 1"]
    params: list = []
    if q.strip():
        pattern = like(q.strip())
        clauses.append(
            "(LOWER(p.name) LIKE ? ESCAPE '\\' OR LOWER(p.sku) LIKE ? ESCAPE '\\' OR LOWER(p.barcode) LIKE ? ESCAPE '\\')"
        )
        params.extend([pattern, pattern, pattern])
    if category_id not in (None, ""):
        clauses.append("p.category_id = ?")
        params.append(int(category_id))
    if brand_id not in (None, ""):
        clauses.append("p.brand_id = ?")
        params.append(int(brand_id))
    if status == "low":
        clauses.append("p.min_stock > 0 AND p.stock <= p.min_stock AND p.stock > 0")
    elif status == "out":
        clauses.append("p.stock <= 0")
    elif status == "expired":
        clauses.append("p.expiry_date IS NOT NULL AND p.expiry_date < ?")
        params.append(today)
    elif status == "expiring":
        soon = (datetime.strptime(today, "%Y-%m-%d") + timedelta(days=30)).strftime("%Y-%m-%d")
        clauses.append("p.expiry_date IS NOT NULL AND p.expiry_date >= ? AND p.expiry_date <= ?")
        params.extend([today, soon])
    where = " AND ".join(clauses)
    page, page_size, offset = page_window(page, page_size)
    total = int(await scalar(db, f"SELECT COUNT(*) FROM products p WHERE {where}", params))
    rows = await db.query(
        PRODUCT_COLUMNS + f" WHERE {where} ORDER BY p.id DESC LIMIT ? OFFSET ?",
        [*params, page_size, offset],
    )
    items = [visible_product(decorate_product(row, today), user["role"]) for row in rows]
    return {"items": items, "total": total, "page": page, "page_size": page_size}


@router.get("/products/{product_id}")
async def get_product(product_id: int, user=Depends(current_user), db=Depends(get_db)):
    today = (await business_today(db)).isoformat()
    row = await db.query_one(PRODUCT_COLUMNS + " WHERE p.id = ?", (product_id,))
    if not row:
        raise HTTPException(status_code=404, detail="Product not found")
    return visible_product(decorate_product(row, today), user["role"])


@router.post("/products")
async def create_product(payload: ProductIn, user=Depends(require_roles(*MANAGERS)), db=Depends(get_db)):
    expiry = check_expiry(payload.expiry_date)
    await _check_product_links(db, payload)
    row = await db.query_one("SELECT COALESCE(MAX(id), 0) + 1 AS n FROM products")
    number = int(row["n"])
    sku = (payload.sku or f"NX-{1000 + number}").strip()
    barcode = (payload.barcode or sku.replace("-", "")).strip()
    product_id = await unique_insert(
        db,
        "INSERT INTO products (name, sku, barcode, category_id, subcategory_id, brand_id, unit_id, description, "
        "price, cost, stock, min_stock, expiry_date, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)",
        (
            payload.name.strip(),
            sku,
            barcode,
            payload.category_id,
            payload.subcategory_id,
            payload.brand_id,
            payload.unit_id,
            payload.description.strip(),
            money(payload.price),
            money(payload.cost),
            payload.stock,
            payload.min_stock,
            expiry,
            now_str(),
        ),
        "That SKU or barcode is already in use",
    )
    if payload.stock:
        await db.insert(
            "INSERT INTO stock_adjustments (product_id, qty_change, stock_after, reason, user_id, created_at) "
            "VALUES (?, ?, ?, 'Opening stock', ?, ?)",
            (product_id, payload.stock, payload.stock, user["id"], now_str()),
        )
    await log_activity(db, user["id"], "create", "product", product_id, f"Added {payload.name.strip()}")
    return await get_product(product_id, user, db)


@router.put("/products/{product_id}")
async def update_product(product_id: int, payload: ProductIn, user=Depends(require_roles(*MANAGERS)), db=Depends(get_db)):
    current = await db.query_one("SELECT * FROM products WHERE id = ?", (product_id,))
    if not current:
        raise HTTPException(status_code=404, detail="Product not found")
    expiry = check_expiry(payload.expiry_date)
    await _check_product_links(db, payload)
    sku = (payload.sku or current["sku"]).strip()
    barcode = (payload.barcode or current["barcode"]).strip()
    try:
        await db.execute(
            "UPDATE products SET name=?, sku=?, barcode=?, category_id=?, subcategory_id=?, brand_id=?, unit_id=?, "
            "description=?, price=?, cost=?, stock=?, min_stock=?, expiry_date=? WHERE id=?",
            (
                payload.name.strip(),
                sku,
                barcode,
                payload.category_id,
                payload.subcategory_id,
                payload.brand_id,
                payload.unit_id,
                payload.description.strip(),
                money(payload.price),
                money(payload.cost),
                payload.stock,
                payload.min_stock,
                expiry,
                product_id,
            ),
        )
    except Exception as exc:
        if "unique" in str(exc).lower():
            raise HTTPException(status_code=409, detail="That SKU or barcode is already in use") from exc
        raise
    delta = float(payload.stock) - float(current["stock"])
    if abs(delta) > 0.0001:
        await db.insert(
            "INSERT INTO stock_adjustments (product_id, qty_change, stock_after, reason, user_id, created_at) "
            "VALUES (?, ?, ?, 'Stock edited on the product', ?, ?)",
            (product_id, delta, payload.stock, user["id"], now_str()),
        )
    await log_activity(db, user["id"], "update", "product", product_id, f"Updated {payload.name.strip()}")
    return await get_product(product_id, user, db)


@router.delete("/products/{product_id}")
async def delete_product(product_id: int, user=Depends(require_roles(*MANAGERS)), db=Depends(get_db)):
    row = await db.query_one("SELECT name FROM products WHERE id = ?", (product_id,))
    if not row:
        raise HTTPException(status_code=404, detail="Product not found")
    await db.execute("UPDATE products SET active = 0 WHERE id = ?", (product_id,))
    await log_activity(db, user["id"], "delete", "product", product_id, f"Archived {row['name']}")
    return {"ok": True}


async def _check_product_links(db, payload: ProductIn):
    if payload.category_id:
        found = await db.query_one("SELECT id FROM categories WHERE id = ?", (payload.category_id,))
        if not found:
            raise HTTPException(status_code=400, detail="Choose a valid category")
    if payload.subcategory_id:
        found = await db.query_one("SELECT category_id FROM subcategories WHERE id = ?", (payload.subcategory_id,))
        if not found or (payload.category_id and found["category_id"] != payload.category_id):
            raise HTTPException(status_code=400, detail="That subcategory does not match the category")
    if payload.brand_id and not await db.query_one("SELECT id FROM brands WHERE id = ?", (payload.brand_id,)):
        raise HTTPException(status_code=400, detail="Choose a valid brand")
    if payload.unit_id and not await db.query_one("SELECT id FROM units WHERE id = ?", (payload.unit_id,)):
        raise HTTPException(status_code=400, detail="Choose a valid unit")


@router.get("/categories")
async def list_categories(user=Depends(current_user), db=Depends(get_db)):
    categories = await db.query("SELECT * FROM categories ORDER BY name")
    subs = await db.query("SELECT * FROM subcategories ORDER BY name")
    grouped: dict[int, list] = {}
    for sub in subs:
        grouped.setdefault(sub["category_id"], []).append(sub)
    items = []
    for category in categories:
        category = dict(category)
        category["subcategories"] = grouped.get(category["id"], [])
        items.append(category)
    return {"items": items, "total": len(items)}


@router.post("/categories")
async def create_category(payload: NameIn, user=Depends(require_roles(*MANAGERS)), db=Depends(get_db)):
    category_id = await unique_insert(
        db,
        "INSERT INTO categories (name, description, active) VALUES (?, ?, 1)",
        (payload.name.strip(), payload.description.strip()),
        "That category already exists",
    )
    await log_activity(db, user["id"], "create", "category", category_id, f"Added category {payload.name.strip()}")
    return {"id": category_id}


@router.put("/categories/{category_id}")
async def update_category(category_id: int, payload: NameIn, user=Depends(require_roles(*MANAGERS)), db=Depends(get_db)):
    if not await db.query_one("SELECT id FROM categories WHERE id = ?", (category_id,)):
        raise HTTPException(status_code=404, detail="Category not found")
    try:
        await db.execute(
            "UPDATE categories SET name = ?, description = ? WHERE id = ?",
            (payload.name.strip(), payload.description.strip(), category_id),
        )
    except Exception as exc:
        if "unique" in str(exc).lower():
            raise HTTPException(status_code=409, detail="That category already exists") from exc
        raise
    return {"ok": True}


@router.delete("/categories/{category_id}")
async def delete_category(category_id: int, user=Depends(require_roles(*MANAGERS)), db=Depends(get_db)):
    used = await scalar(db, "SELECT COUNT(*) FROM products WHERE category_id = ? AND active = 1", (category_id,))
    if used:
        await db.execute("UPDATE categories SET active = 0 WHERE id = ?", (category_id,))
    else:
        await db.execute("DELETE FROM subcategories WHERE category_id = ?", (category_id,))
        await db.execute("DELETE FROM categories WHERE id = ?", (category_id,))
    await log_activity(db, user["id"], "delete", "category", category_id, "Removed a category")
    return {"ok": True}


@router.post("/subcategories")
async def create_subcategory(payload: SubcategoryIn, user=Depends(require_roles(*MANAGERS)), db=Depends(get_db)):
    if not await db.query_one("SELECT id FROM categories WHERE id = ?", (payload.category_id,)):
        raise HTTPException(status_code=400, detail="Choose a valid category")
    sub_id = await db.insert(
        "INSERT INTO subcategories (category_id, name, active) VALUES (?, ?, 1)",
        (payload.category_id, payload.name.strip()),
    )
    return {"id": sub_id}


@router.delete("/subcategories/{subcategory_id}")
async def delete_subcategory(subcategory_id: int, user=Depends(require_roles(*MANAGERS)), db=Depends(get_db)):
    used = await scalar(db, "SELECT COUNT(*) FROM products WHERE subcategory_id = ? AND active = 1", (subcategory_id,))
    if used:
        await db.execute("UPDATE subcategories SET active = 0 WHERE id = ?", (subcategory_id,))
    else:
        await db.execute("DELETE FROM subcategories WHERE id = ?", (subcategory_id,))
    return {"ok": True}


async def simple_list(db, table: str):
    rows = await db.query(f"SELECT * FROM {table} ORDER BY name")
    return {"items": rows, "total": len(rows)}


@router.get("/brands")
async def list_brands(user=Depends(current_user), db=Depends(get_db)):
    return await simple_list(db, "brands")


@router.post("/brands")
async def create_brand(payload: BrandIn, user=Depends(require_roles(*MANAGERS)), db=Depends(get_db)):
    brand_id = await unique_insert(
        db, "INSERT INTO brands (name, active) VALUES (?, 1)", (payload.name.strip(),), "That brand already exists"
    )
    await log_activity(db, user["id"], "create", "brand", brand_id, f"Added brand {payload.name.strip()}")
    return {"id": brand_id}


@router.put("/brands/{brand_id}")
async def update_brand(brand_id: int, payload: BrandIn, user=Depends(require_roles(*MANAGERS)), db=Depends(get_db)):
    try:
        changed = await db.execute("UPDATE brands SET name = ? WHERE id = ?", (payload.name.strip(), brand_id))
    except Exception as exc:
        if "unique" in str(exc).lower():
            raise HTTPException(status_code=409, detail="That brand already exists") from exc
        raise
    if not changed:
        raise HTTPException(status_code=404, detail="Brand not found")
    return {"ok": True}


@router.delete("/brands/{brand_id}")
async def delete_brand(brand_id: int, user=Depends(require_roles(*MANAGERS)), db=Depends(get_db)):
    used = await scalar(db, "SELECT COUNT(*) FROM products WHERE brand_id = ? AND active = 1", (brand_id,))
    if used:
        await db.execute("UPDATE brands SET active = 0 WHERE id = ?", (brand_id,))
    else:
        await db.execute("DELETE FROM brands WHERE id = ?", (brand_id,))
    return {"ok": True}


@router.get("/units")
async def list_units(user=Depends(current_user), db=Depends(get_db)):
    return await simple_list(db, "units")


@router.post("/units")
async def create_unit(payload: UnitIn, user=Depends(require_roles(*MANAGERS)), db=Depends(get_db)):
    unit_id = await unique_insert(
        db,
        "INSERT INTO units (name, short_name, active) VALUES (?, ?, 1)",
        (payload.name.strip(), payload.short_name.strip()),
        "That unit already exists",
    )
    return {"id": unit_id}


@router.put("/units/{unit_id}")
async def update_unit(unit_id: int, payload: UnitIn, user=Depends(require_roles(*MANAGERS)), db=Depends(get_db)):
    changed = await db.execute(
        "UPDATE units SET name = ?, short_name = ? WHERE id = ?",
        (payload.name.strip(), payload.short_name.strip(), unit_id),
    )
    if not changed:
        raise HTTPException(status_code=404, detail="Unit not found")
    return {"ok": True}


@router.delete("/units/{unit_id}")
async def delete_unit(unit_id: int, user=Depends(require_roles(*MANAGERS)), db=Depends(get_db)):
    used = await scalar(db, "SELECT COUNT(*) FROM products WHERE unit_id = ? AND active = 1", (unit_id,))
    if used:
        await db.execute("UPDATE units SET active = 0 WHERE id = ?", (unit_id,))
    else:
        await db.execute("DELETE FROM units WHERE id = ?", (unit_id,))
    return {"ok": True}


async def list_parties(db, table: str, q: str, page: int, page_size: int):
    clauses = ["active = 1"]
    params: list = []
    if q.strip():
        pattern = like(q.strip())
        clauses.append("(LOWER(name) LIKE ? ESCAPE '\\' OR LOWER(email) LIKE ? ESCAPE '\\' OR phone LIKE ?)")
        params.extend([pattern, pattern, pattern])
    where = " AND ".join(clauses)
    page, page_size, offset = page_window(page, page_size)
    total = int(await scalar(db, f"SELECT COUNT(*) FROM {table} WHERE {where}", params))
    rows = await db.query(
        f"SELECT * FROM {table} WHERE {where} ORDER BY name LIMIT ? OFFSET ?",
        [*params, page_size, offset],
    )
    return {"items": rows, "total": total, "page": page, "page_size": page_size}


@router.get("/customers")
async def list_customers(q: str = "", page: int = 1, page_size: int = 20, user=Depends(current_user), db=Depends(get_db)):
    return await list_parties(db, "customers", q, page, page_size)


@router.post("/customers")
async def create_customer(payload: PartyIn, user=Depends(current_user), db=Depends(get_db)):
    customer_id = await db.insert(
        "INSERT INTO customers (name, email, phone, address, active, created_at) VALUES (?, ?, ?, ?, 1, ?)",
        (payload.name.strip(), payload.email.strip(), payload.phone.strip(), payload.address.strip(), now_str()),
    )
    await log_activity(db, user["id"], "create", "customer", customer_id, f"Added customer {payload.name.strip()}")
    return await db.query_one("SELECT * FROM customers WHERE id = ?", (customer_id,))


@router.put("/customers/{customer_id}")
async def update_customer(customer_id: int, payload: PartyIn, user=Depends(require_roles(*MANAGERS)), db=Depends(get_db)):
    changed = await db.execute(
        "UPDATE customers SET name=?, email=?, phone=?, address=? WHERE id=?",
        (payload.name.strip(), payload.email.strip(), payload.phone.strip(), payload.address.strip(), customer_id),
    )
    if not changed:
        raise HTTPException(status_code=404, detail="Customer not found")
    return await db.query_one("SELECT * FROM customers WHERE id = ?", (customer_id,))


@router.delete("/customers/{customer_id}")
async def delete_customer(customer_id: int, user=Depends(require_roles(*MANAGERS)), db=Depends(get_db)):
    used = await scalar(db, "SELECT COUNT(*) FROM sales WHERE customer_id = ?", (customer_id,))
    if used:
        await db.execute("UPDATE customers SET active = 0 WHERE id = ?", (customer_id,))
    else:
        await db.execute("DELETE FROM customers WHERE id = ?", (customer_id,))
    return {"ok": True}


@router.get("/suppliers")
async def list_suppliers(q: str = "", page: int = 1, page_size: int = 20, user=Depends(require_roles(*MANAGERS)), db=Depends(get_db)):
    return await list_parties(db, "suppliers", q, page, page_size)


@router.post("/suppliers")
async def create_supplier(payload: PartyIn, user=Depends(require_roles(*MANAGERS)), db=Depends(get_db)):
    supplier_id = await db.insert(
        "INSERT INTO suppliers (name, company, email, phone, address, active, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)",
        (
            payload.name.strip(),
            payload.company.strip(),
            payload.email.strip(),
            payload.phone.strip(),
            payload.address.strip(),
            now_str(),
        ),
    )
    await log_activity(db, user["id"], "create", "supplier", supplier_id, f"Added supplier {payload.name.strip()}")
    return await db.query_one("SELECT * FROM suppliers WHERE id = ?", (supplier_id,))


@router.put("/suppliers/{supplier_id}")
async def update_supplier(supplier_id: int, payload: PartyIn, user=Depends(require_roles(*MANAGERS)), db=Depends(get_db)):
    changed = await db.execute(
        "UPDATE suppliers SET name=?, company=?, email=?, phone=?, address=? WHERE id=?",
        (payload.name.strip(), payload.company.strip(), payload.email.strip(), payload.phone.strip(), payload.address.strip(), supplier_id),
    )
    if not changed:
        raise HTTPException(status_code=404, detail="Supplier not found")
    return await db.query_one("SELECT * FROM suppliers WHERE id = ?", (supplier_id,))


@router.delete("/suppliers/{supplier_id}")
async def delete_supplier(supplier_id: int, user=Depends(require_roles(*MANAGERS)), db=Depends(get_db)):
    used = await scalar(db, "SELECT COUNT(*) FROM purchases WHERE supplier_id = ?", (supplier_id,))
    if used:
        await db.execute("UPDATE suppliers SET active = 0 WHERE id = ?", (supplier_id,))
    else:
        await db.execute("DELETE FROM suppliers WHERE id = ?", (supplier_id,))
    return {"ok": True}


@router.get("/purchases")
async def list_purchases(q: str = "", page: int = 1, page_size: int = 20, user=Depends(require_roles(*MANAGERS)), db=Depends(get_db)):
    clauses = ["1 = 1"]
    params: list = []
    if q.strip():
        pattern = like(q.strip())
        clauses.append("(LOWER(p.reference) LIKE ? ESCAPE '\\' OR LOWER(su.name) LIKE ? ESCAPE '\\')")
        params.extend([pattern, pattern])
    where = " AND ".join(clauses)
    page, page_size, offset = page_window(page, page_size)
    total = int(
        await scalar(
            db,
            "SELECT COUNT(*) FROM purchases p"
            + (" LEFT JOIN suppliers su ON su.id = p.supplier_id" if q.strip() else "")
            + f" WHERE {where}",
            params,
        )
    )
    rows = await db.query(
        "SELECT p.*, su.name AS supplier_name FROM purchases p LEFT JOIN suppliers su ON su.id = p.supplier_id "
        f"WHERE {where} ORDER BY p.purchased_at DESC LIMIT ? OFFSET ?",
        [*params, page_size, offset],
    )
    return {"items": rows, "total": total, "page": page, "page_size": page_size}


@router.get("/purchases/{purchase_id}")
async def get_purchase(purchase_id: int, user=Depends(require_roles(*MANAGERS)), db=Depends(get_db)):
    purchase = await _purchase_detail(db, purchase_id)
    if not purchase:
        raise HTTPException(status_code=404, detail="Purchase not found")
    return purchase


@router.post("/purchases")
async def create_purchase(payload: PurchaseIn, user=Depends(require_roles(*MANAGERS)), db=Depends(get_db)):
    supplier = await db.query_one("SELECT id FROM suppliers WHERE id = ? AND active = 1", (payload.supplier_id,))
    if not supplier:
        raise HTTPException(status_code=400, detail="Choose an active supplier")
    lines = []
    subtotal = 0.0
    for item in payload.items:
        product = await db.query_one("SELECT * FROM products WHERE id = ? AND active = 1", (item.product_id,))
        if not product:
            raise HTTPException(status_code=400, detail="One of the products is not available")
        cost = money(item.cost if item.cost is not None else product["cost"])
        line_total = money(item.qty * cost)
        subtotal = money(subtotal + line_total)
        lines.append((product, item.qty, cost, line_total))
    reference = await next_reference(db, "purchases", "PUR")
    purchase_id = await db.insert(
        "INSERT INTO purchases (reference, supplier_id, store_id, user_id, purchased_at, subtotal, discount_amount, "
        "tax_rate, tax_amount, total, status, notes) VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0, ?, 'received', ?)",
        (reference, payload.supplier_id, payload.store_id, user["id"], now_str(), subtotal, subtotal, payload.notes.strip()),
    )
    undo = [("DELETE FROM purchase_items WHERE purchase_id = ?", (purchase_id,)), ("DELETE FROM purchases WHERE id = ?", (purchase_id,))]
    try:
        for product, qty, cost, line_total in lines:
            await db.insert(
                "INSERT INTO purchase_items (purchase_id, product_id, qty, cost, total) VALUES (?, ?, ?, ?, ?)",
                (purchase_id, product["id"], qty, cost, line_total),
            )
            new_stock = float(product["stock"]) + float(qty)
            new_cost = money((float(product["stock"]) * float(product["cost"]) + float(qty) * cost) / new_stock)
            await db.execute("UPDATE products SET stock = ?, cost = ? WHERE id = ?", (new_stock, new_cost, product["id"]))
            undo.append(("UPDATE products SET stock = ?, cost = ? WHERE id = ?", (product["stock"], product["cost"], product["id"])))
        await log_activity(db, user["id"], "purchase", "purchase", purchase_id, f"Received {reference}")
    except Exception:
        await compensate(db, undo)
        raise
    return await _purchase_detail(db, purchase_id)


async def _purchase_detail(db, purchase_id: int):
    purchase = await db.query_one(
        "SELECT p.*, su.name AS supplier_name, st.name AS store_name, u.name AS buyer_name "
        "FROM purchases p LEFT JOIN suppliers su ON su.id = p.supplier_id "
        "LEFT JOIN stores st ON st.id = p.store_id LEFT JOIN users u ON u.id = p.user_id WHERE p.id = ?",
        (purchase_id,),
    )
    if not purchase:
        return None
    items = await db.query(
        "SELECT pi.*, pr.name AS product_name, pr.sku, "
        "COALESCE((SELECT SUM(ri.qty) FROM purchase_return_items ri JOIN purchase_returns r ON r.id = ri.return_id "
        "WHERE r.purchase_id = pi.purchase_id AND ri.product_id = pi.product_id), 0) AS returned_qty "
        "FROM purchase_items pi JOIN products pr ON pr.id = pi.product_id WHERE pi.purchase_id = ? ORDER BY pi.id",
        (purchase_id,),
    )
    purchase = dict(purchase)
    purchase["items"] = items
    return purchase


@router.get("/sales")
async def list_sales(q: str = "", page: int = 1, page_size: int = 20, user=Depends(current_user), db=Depends(get_db)):
    clauses = ["1 = 1"]
    params: list = []
    if q.strip():
        pattern = like(q.strip())
        clauses.append("(LOWER(s.reference) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(cu.name, '')) LIKE ? ESCAPE '\\')")
        params.extend([pattern, pattern])
    where = " AND ".join(clauses)
    page, page_size, offset = page_window(page, page_size)
    total = int(
        await scalar(
            db,
            "SELECT COUNT(*) FROM sales s"
            + (" LEFT JOIN customers cu ON cu.id = s.customer_id" if q.strip() else "")
            + f" WHERE {where}",
            params,
        )
    )
    rows = await db.query(
        "SELECT s.*, COALESCE(cu.name, 'Walk-in') AS customer_name, st.name AS store_name, u.name AS cashier_name "
        "FROM sales s LEFT JOIN customers cu ON cu.id = s.customer_id LEFT JOIN stores st ON st.id = s.store_id "
        f"LEFT JOIN users u ON u.id = s.user_id WHERE {where} ORDER BY s.sold_at DESC, s.id DESC LIMIT ? OFFSET ?",
        [*params, page_size, offset],
    )
    return {"items": rows, "total": total, "page": page, "page_size": page_size}


@router.get("/sales/{sale_id}")
async def get_sale(sale_id: int, user=Depends(current_user), db=Depends(get_db)):
    sale = await _sale_detail(db, sale_id)
    if not sale:
        raise HTTPException(status_code=404, detail="Sale not found")
    settings = await load_settings(db)
    sale["settings"] = settings
    return sale


@router.post("/sales")
async def create_sale(payload: SaleIn, user=Depends(current_user), db=Depends(get_db)):
    if payload.payment_method not in {"cash", "card", "upi", "credit"}:
        raise HTTPException(status_code=400, detail="Choose cash, card, UPI, or credit")
    if payload.discount_type not in {"fixed", "percent"}:
        raise HTTPException(status_code=400, detail="Discount must be fixed or percent")
    if payload.discount_value < 0:
        raise HTTPException(status_code=400, detail="Discount cannot be negative")
    if not await db.query_one("SELECT id FROM stores WHERE id = ? AND active = 1", (payload.store_id,)):
        raise HTTPException(status_code=400, detail="Choose a store")
    if payload.customer_id and not await db.query_one(
        "SELECT id FROM customers WHERE id = ? AND active = 1", (payload.customer_id,)
    ):
        raise HTTPException(status_code=400, detail="Choose an active customer")
    settings = await load_settings(db)
    tax_rate = payload.tax_rate if payload.tax_rate is not None else float(settings.get("tax_rate") or 0)
    if tax_rate < 0 or tax_rate > 40:
        raise HTTPException(status_code=400, detail="Tax rate must be between 0 and 40")
    today = (await business_today(db)).isoformat()
    lines = []
    subtotal = 0.0
    for item in payload.items:
        product = await db.query_one("SELECT * FROM products WHERE id = ? AND active = 1", (item.product_id,))
        if not product:
            raise HTTPException(status_code=400, detail="One of the products is not available")
        if product["expiry_date"] and product["expiry_date"] < today:
            raise HTTPException(status_code=400, detail=f"{product['name']} is expired and cannot be sold")
        if float(product["stock"]) < float(item.qty):
            raise HTTPException(status_code=400, detail=f"Not enough stock for {product['name']}")
        line_total = money(float(item.qty) * float(product["price"]))
        subtotal = money(subtotal + line_total)
        lines.append((product, float(item.qty), line_total))
    if payload.discount_type == "percent":
        if payload.discount_value > 100:
            raise HTTPException(status_code=400, detail="Percent discount cannot exceed 100")
        discount_amount = money(subtotal * payload.discount_value / 100)
    else:
        discount_amount = money(payload.discount_value)
    if discount_amount > subtotal:
        raise HTTPException(status_code=400, detail="Discount cannot exceed the subtotal")
    taxable = money(subtotal - discount_amount)
    tax_amount = money(taxable * tax_rate / 100)
    total = money(taxable + tax_amount)
    if payload.payment_method == "credit":
        amount_paid = money(payload.amount_paid or 0)
        if amount_paid < 0 or amount_paid - total > 0.001:
            raise HTTPException(status_code=400, detail="Amount paid cannot exceed the total")
        status = "paid" if amount_paid + 0.001 >= total else "partial" if amount_paid > 0 else "due"
        change = 0.0
    else:
        tendered = total if payload.amount_paid is None else money(payload.amount_paid)
        if payload.payment_method == "cash" and tendered + 0.001 < total:
            raise HTTPException(status_code=400, detail="Cash received is less than the total")
        amount_paid = total
        status = "paid"
        change = money(max(0, tendered - total)) if payload.payment_method == "cash" else 0.0
    reference = await next_reference(db, "sales", "SAL")
    sale_id = await db.insert(
        "INSERT INTO sales (reference, customer_id, store_id, user_id, sold_at, subtotal, discount_type, "
        "discount_value, discount_amount, tax_rate, tax_amount, total, amount_paid, payment_method, status, notes) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (
            reference,
            payload.customer_id,
            payload.store_id,
            user["id"],
            now_str(),
            subtotal,
            payload.discount_type,
            money(payload.discount_value),
            discount_amount,
            tax_rate,
            tax_amount,
            total,
            amount_paid,
            payload.payment_method,
            status,
            payload.notes.strip(),
        ),
    )
    undo = [("DELETE FROM sale_items WHERE sale_id = ?", (sale_id,)), ("DELETE FROM sales WHERE id = ?", (sale_id,))]
    try:
        for product, qty, line_total in lines:
            await db.insert(
                "INSERT INTO sale_items (sale_id, product_id, qty, price, cost, total) VALUES (?, ?, ?, ?, ?, ?)",
                (sale_id, product["id"], qty, money(product["price"]), money(product["cost"]), line_total),
            )
            changed = await db.execute(
                "UPDATE products SET stock = stock - ? WHERE id = ? AND stock >= ?",
                (qty, product["id"], qty),
            )
            if changed != 1:
                raise HTTPException(status_code=400, detail=f"Not enough stock for {product['name']}")
            undo.append(("UPDATE products SET stock = stock + ? WHERE id = ?", (qty, product["id"])))
        await log_activity(db, user["id"], "sale", "sale", sale_id, f"Completed {reference}")
    except Exception:
        await compensate(db, undo)
        raise
    sale = await _sale_detail(db, sale_id)
    sale["change_due"] = change
    sale["settings"] = settings
    return sale


async def _sale_detail(db, sale_id: int):
    sale = await db.query_one(
        "SELECT s.*, COALESCE(cu.name, 'Walk-in') AS customer_name, cu.phone AS customer_phone, cu.email AS customer_email, "
        "st.name AS store_name, u.name AS cashier_name FROM sales s "
        "LEFT JOIN customers cu ON cu.id = s.customer_id LEFT JOIN stores st ON st.id = s.store_id "
        "LEFT JOIN users u ON u.id = s.user_id WHERE s.id = ?",
        (sale_id,),
    )
    if not sale:
        return None
    items = await db.query(
        "SELECT si.*, p.name AS product_name, p.sku, "
        "COALESCE((SELECT SUM(ri.qty) FROM sale_return_items ri WHERE ri.sale_item_id = si.id), 0) AS returned_qty "
        "FROM sale_items si JOIN products p ON p.id = si.product_id WHERE si.sale_id = ? ORDER BY si.id",
        (sale_id,),
    )
    sale = dict(sale)
    sale["items"] = items
    return sale


@router.get("/sale-returns")
async def list_sale_returns(page: int = 1, page_size: int = 20, user=Depends(current_user), db=Depends(get_db)):
    page, page_size, offset = page_window(page, page_size)
    total = int(await scalar(db, "SELECT COUNT(*) FROM sale_returns"))
    rows = await db.query(
        "SELECT r.*, s.reference AS sale_reference, u.name AS user_name FROM sale_returns r "
        "JOIN sales s ON s.id = r.sale_id LEFT JOIN users u ON u.id = r.user_id "
        "ORDER BY r.returned_at DESC LIMIT ? OFFSET ?",
        (page_size, offset),
    )
    return {"items": rows, "total": total, "page": page, "page_size": page_size}


@router.post("/sale-returns")
async def create_sale_return(payload: SaleReturnIn, user=Depends(current_user), db=Depends(get_db)):
    sale = await _sale_detail(db, payload.sale_id)
    if not sale:
        raise HTTPException(status_code=404, detail="Sale not found")
    lines = []
    subtotal = 0.0
    tax_amount = 0.0
    for item in payload.items:
        source = next((line for line in sale["items"] if line["id"] == item.sale_item_id), None)
        if not source:
            raise HTTPException(status_code=400, detail="That line is not on the sale")
        remaining = float(source["qty"]) - float(source["returned_qty"])
        if item.qty - remaining > 0.0001:
            raise HTTPException(status_code=400, detail=f"Only {remaining:g} of {source['product_name']} can be returned")
        line_sub = money(float(item.qty) * float(source["price"]))
        share = line_sub / float(sale["subtotal"]) if sale["subtotal"] else 0
        disc = money(float(sale["discount_amount"]) * share)
        taxable = money(line_sub - disc)
        tax = money(taxable * float(sale["tax_rate"]) / 100)
        subtotal = money(subtotal + taxable)
        tax_amount = money(tax_amount + tax)
        lines.append((source, float(item.qty), taxable, tax))
    reference = await next_reference(db, "sale_returns", "SR")
    return_id = await db.insert(
        "INSERT INTO sale_returns (reference, sale_id, user_id, returned_at, subtotal, tax_amount, total, reason, notes) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, '')",
        (reference, sale["id"], user["id"], now_str(), subtotal, tax_amount, money(subtotal + tax_amount), payload.reason.strip()),
    )
    for source, qty, taxable, tax in lines:
        await db.insert(
            "INSERT INTO sale_return_items (return_id, sale_item_id, product_id, qty, price, cost, total) "
            "VALUES (?, ?, ?, ?, ?, ?, ?)",
            (return_id, source["id"], source["product_id"], qty, source["price"], source["cost"], taxable),
        )
        await db.execute("UPDATE products SET stock = stock + ? WHERE id = ?", (qty, source["product_id"]))
    await log_activity(db, user["id"], "return", "sale_return", return_id, f"Returned against {sale['reference']}")
    return {"id": return_id, "reference": reference, "total": money(subtotal + tax_amount)}


@router.get("/purchase-returns")
async def list_purchase_returns(page: int = 1, page_size: int = 20, user=Depends(require_roles(*MANAGERS)), db=Depends(get_db)):
    page, page_size, offset = page_window(page, page_size)
    total = int(await scalar(db, "SELECT COUNT(*) FROM purchase_returns"))
    rows = await db.query(
        "SELECT r.*, p.reference AS purchase_reference FROM purchase_returns r "
        "JOIN purchases p ON p.id = r.purchase_id ORDER BY r.returned_at DESC LIMIT ? OFFSET ?",
        (page_size, offset),
    )
    return {"items": rows, "total": total, "page": page, "page_size": page_size}


@router.post("/purchase-returns")
async def create_purchase_return(payload: PurchaseReturnIn, user=Depends(require_roles(*MANAGERS)), db=Depends(get_db)):
    purchase = await _purchase_detail(db, payload.purchase_id)
    if not purchase:
        raise HTTPException(status_code=404, detail="Purchase not found")
    total = 0.0
    lines = []
    for item in payload.items:
        source = next((line for line in purchase["items"] if line["product_id"] == item.product_id), None)
        if not source:
            raise HTTPException(status_code=400, detail="That product is not on the purchase")
        remaining = float(source["qty"]) - float(source["returned_qty"])
        if item.qty - remaining > 0.0001:
            raise HTTPException(status_code=400, detail="Return quantity is higher than what was received")
        product = await db.query_one("SELECT stock, name FROM products WHERE id = ?", (item.product_id,))
        if float(product["stock"]) < float(item.qty):
            raise HTTPException(status_code=400, detail=f"Not enough on-hand stock to return {product['name']}")
        line_total = money(float(item.qty) * float(source["cost"]))
        total = money(total + line_total)
        lines.append((source, float(item.qty), line_total))
    reference = await next_reference(db, "purchase_returns", "PR")
    return_id = await db.insert(
        "INSERT INTO purchase_returns (reference, purchase_id, user_id, returned_at, total, reason, notes) "
        "VALUES (?, ?, ?, ?, ?, ?, '')",
        (reference, purchase["id"], user["id"], now_str(), total, payload.reason.strip()),
    )
    for source, qty, line_total in lines:
        await db.insert(
            "INSERT INTO purchase_return_items (return_id, product_id, qty, cost, total) VALUES (?, ?, ?, ?, ?)",
            (return_id, source["product_id"], qty, source["cost"], line_total),
        )
        changed = await db.execute(
            "UPDATE products SET stock = stock - ? WHERE id = ? AND stock >= ?",
            (qty, source["product_id"], qty),
        )
        if changed != 1:
            raise HTTPException(status_code=400, detail="Stock changed while returning the purchase")
    await log_activity(db, user["id"], "return", "purchase_return", return_id, f"Vendor return {reference}")
    return {"id": return_id, "reference": reference, "total": total}


@router.get("/stock")
async def stock(q: str = "", status: str = "", page: int = 1, page_size: int = 30, user=Depends(require_roles(*MANAGERS)), db=Depends(get_db)):
    return await list_products(q=q, category_id=None, brand_id=None, status=status, page=page, page_size=page_size, user=user, db=db)


@router.get("/stock/adjustments")
async def list_adjustments(page: int = 1, page_size: int = 20, user=Depends(require_roles(*MANAGERS)), db=Depends(get_db)):
    page, page_size, offset = page_window(page, page_size)
    total = int(await scalar(db, "SELECT COUNT(*) FROM stock_adjustments"))
    rows = await db.query(
        "SELECT a.*, p.name AS product_name, p.sku, u.name AS user_name FROM stock_adjustments a "
        "JOIN products p ON p.id = a.product_id LEFT JOIN users u ON u.id = a.user_id "
        "ORDER BY a.created_at DESC LIMIT ? OFFSET ?",
        (page_size, offset),
    )
    return {"items": rows, "total": total, "page": page, "page_size": page_size}


@router.post("/stock/adjustments")
async def create_adjustment(payload: AdjustmentIn, user=Depends(require_roles(*MANAGERS)), db=Depends(get_db)):
    if abs(payload.qty_change) < 0.0001:
        raise HTTPException(status_code=400, detail="Enter a quantity change")
    product = await db.query_one("SELECT * FROM products WHERE id = ? AND active = 1", (payload.product_id,))
    if not product:
        raise HTTPException(status_code=404, detail="Product not found")
    new_stock = float(product["stock"]) + float(payload.qty_change)
    if new_stock < -0.0001:
        raise HTTPException(status_code=400, detail="Stock cannot go below zero")
    new_stock = money(max(0, new_stock)) if abs(new_stock) > 0.0001 else 0
    # Keep fractional quantities exact rather than forcing cents. Stock is a quantity.
    new_stock = round(float(product["stock"]) + float(payload.qty_change), 3)
    await db.execute("UPDATE products SET stock = ? WHERE id = ?", (new_stock, product["id"]))
    adjustment_id = await db.insert(
        "INSERT INTO stock_adjustments (product_id, qty_change, stock_after, reason, user_id, created_at) "
        "VALUES (?, ?, ?, ?, ?, ?)",
        (product["id"], payload.qty_change, new_stock, payload.reason.strip(), user["id"], now_str()),
    )
    await log_activity(db, user["id"], "adjust", "stock", adjustment_id, f"{payload.reason.strip()} · {product['name']}")
    return {"id": adjustment_id, "stock": new_stock}


@router.get("/expenses")
async def list_expenses(page: int = 1, page_size: int = 20, user=Depends(require_roles(*MANAGERS)), db=Depends(get_db)):
    page, page_size, offset = page_window(page, page_size)
    total = int(await scalar(db, "SELECT COUNT(*) FROM expenses"))
    rows = await db.query(
        "SELECT e.*, u.name AS user_name, st.name AS store_name FROM expenses e "
        "LEFT JOIN users u ON u.id = e.user_id LEFT JOIN stores st ON st.id = e.store_id "
        "ORDER BY e.spent_at DESC LIMIT ? OFFSET ?",
        (page_size, offset),
    )
    return {"items": rows, "total": total, "page": page, "page_size": page_size}


@router.post("/expenses")
async def create_expense(payload: ExpenseIn, user=Depends(require_roles(*MANAGERS)), db=Depends(get_db)):
    spent = payload.spent_at or now_str()
    if len(spent) == 10:
        spent += " 09:00:00"
    expense_id = await db.insert(
        "INSERT INTO expenses (category, amount, spent_at, description, user_id, store_id) VALUES (?, ?, ?, ?, ?, ?)",
        (payload.category.strip(), money(payload.amount), spent, payload.description.strip(), user["id"], payload.store_id),
    )
    await log_activity(db, user["id"], "create", "expense", expense_id, f"{payload.category} expense")
    return {"id": expense_id}


@router.delete("/expenses/{expense_id}")
async def delete_expense(expense_id: int, user=Depends(require_roles(*MANAGERS)), db=Depends(get_db)):
    changed = await db.execute("DELETE FROM expenses WHERE id = ?", (expense_id,))
    if not changed:
        raise HTTPException(status_code=404, detail="Expense not found")
    return {"ok": True}


@router.get("/users")
async def list_users(user=Depends(require_roles("admin")), db=Depends(get_db)):
    rows = await db.query(
        "SELECT id, name, email, role, phone, active, created_at FROM users ORDER BY id"
    )
    return {"items": rows, "total": len(rows)}


@router.post("/users")
async def create_user(payload: UserIn, user=Depends(require_roles("admin")), db=Depends(get_db)):
    if payload.role not in STAFF:
        raise HTTPException(status_code=400, detail="Role must be admin, manager, or cashier")
    if not payload.password:
        raise HTTPException(status_code=400, detail="Set a password for the new user")
    check_password(payload.password)
    email = parse_email(payload.email)
    user_id = await unique_insert(
        db,
        "INSERT INTO users (name, email, password_hash, role, phone, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        (payload.name.strip(), email, await hash_password(payload.password), payload.role, payload.phone.strip(), 1 if payload.active else 0, now_str()),
        "An account with that email already exists",
    )
    await log_activity(db, user["id"], "create", "user", user_id, f"Added {payload.role} {payload.name.strip()}")
    created = await db.query_one("SELECT id, name, email, role, phone, active, created_at FROM users WHERE id = ?", (user_id,))
    return created


@router.put("/users/{user_id}")
async def update_user(user_id: int, payload: UserIn, user=Depends(require_roles("admin")), db=Depends(get_db)):
    existing = await db.query_one("SELECT * FROM users WHERE id = ?", (user_id,))
    if not existing:
        raise HTTPException(status_code=404, detail="User not found")
    if payload.role not in STAFF:
        raise HTTPException(status_code=400, detail="Role must be admin, manager, or cashier")
    if user_id == user["id"] and payload.role != "admin":
        raise HTTPException(status_code=400, detail="You cannot change your own role")
    if user_id == user["id"] and not payload.active:
        raise HTTPException(status_code=400, detail="You cannot deactivate your own account")
    email = parse_email(payload.email)
    try:
        await db.execute(
            "UPDATE users SET name=?, email=?, role=?, phone=?, active=? WHERE id=?",
            (payload.name.strip(), email, payload.role, payload.phone.strip(), 1 if payload.active else 0, user_id),
        )
    except Exception as exc:
        if "unique" in str(exc).lower():
            raise HTTPException(status_code=409, detail="An account with that email already exists") from exc
        raise
    if payload.password:
        check_password(payload.password)
        await db.execute("UPDATE users SET password_hash = ? WHERE id = ?", (await hash_password(payload.password), user_id))
        await password_reset.bump_session_version(db, user_id)
    await log_activity(db, user["id"], "update", "user", user_id, f"Updated {payload.name.strip()}")
    return await db.query_one("SELECT id, name, email, role, phone, active, created_at FROM users WHERE id = ?", (user_id,))


@router.delete("/users/{user_id}")
async def delete_user(user_id: int, user=Depends(require_roles("admin")), db=Depends(get_db)):
    if user_id == user["id"]:
        raise HTTPException(status_code=400, detail="You cannot deactivate your own account")
    changed = await db.execute("UPDATE users SET active = 0 WHERE id = ?", (user_id,))
    if not changed:
        raise HTTPException(status_code=404, detail="User not found")
    return {"ok": True}


@router.get("/settings")
async def get_settings(user=Depends(current_user), db=Depends(get_db)):
    return await load_settings(db)


@router.put("/settings")
async def update_settings(payload: SettingsIn, user=Depends(require_roles("admin")), db=Depends(get_db)):
    data = payload.model_dump(exclude_none=True)
    if "tax_rate" in data and (data["tax_rate"] < 0 or data["tax_rate"] > 40):
        raise HTTPException(status_code=400, detail="Tax rate must be between 0 and 40")
    for key, value in data.items():
        await db.execute(
            'INSERT INTO settings ("key", value) VALUES (?, ?) ON CONFLICT("key") DO UPDATE SET value = excluded.value',
            (key, str(value)),
        )
    await log_activity(db, user["id"], "update", "settings", None, "Updated store settings")
    return await load_settings(db)


@router.get("/activity")
async def activity(q: str = "", page: int = 1, page_size: int = 30, user=Depends(require_roles(*MANAGERS)), db=Depends(get_db)):
    clauses = ["1 = 1"]
    params: list = []
    if q.strip():
        pattern = like(q.strip())
        clauses.append("(LOWER(a.action) LIKE ? ESCAPE '\\' OR LOWER(a.details) LIKE ? ESCAPE '\\' OR LOWER(a.entity) LIKE ? ESCAPE '\\')")
        params.extend([pattern, pattern, pattern])
    where = " AND ".join(clauses)
    page, page_size, offset = page_window(page, page_size)
    total = int(await scalar(db, f"SELECT COUNT(*) FROM activity_logs a WHERE {where}", params))
    rows = await db.query(
        "SELECT a.*, u.name AS user_name FROM activity_logs a LEFT JOIN users u ON u.id = a.user_id "
        f"WHERE {where} ORDER BY a.id DESC LIMIT ? OFFSET ?",
        [*params, page_size, offset],
    )
    return {"items": rows, "total": total, "page": page, "page_size": page_size}


@router.get("/reports/{kind}/export")
async def export_report(
    kind: str,
    export_format: str = Query("csv", alias="format"),
    start: str | None = None,
    end: str | None = None,
    store_id: int | None = None,
    user=Depends(require_roles(*MANAGERS)),
    db=Depends(get_db),
):
    report = await _report(db, kind, start, end, store_id)
    if export_format == "pdf":
        return report_pdf(report)
    if export_format == "csv":
        return report_csv(report)
    raise HTTPException(status_code=400, detail="Export format must be csv or pdf")


@router.get("/reports/{kind}")
async def read_report(
    response: Response,
    kind: str,
    start: str | None = None,
    end: str | None = None,
    store_id: int | None = None,
    user=Depends(require_roles(*MANAGERS)),
    db=Depends(get_db),
):
    key = ("report", kind, start, end, store_id)
    data = cache.get(key)
    if data is None:
        data = cache.put(key, await _report(db, kind, start, end, store_id))
    browser_cache(response)
    return data


async def _report(db, kind: str, start: str | None, end: str | None, store_id):
    today = await business_today(db)
    try:
        finish = parse_day(end) if end else today
        begin = parse_day(start) if start else finish.replace(month=1, day=1)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Use YYYY-MM-DD dates") from exc
    if begin > finish:
        raise HTTPException(status_code=400, detail="The start date is after the end date")
    return await build_report(db, kind, begin, finish, store_id, await load_settings(db))
