"""Dashboard, reports, and other queries shared by the routes."""

from __future__ import annotations

import csv
import io
from datetime import date, datetime, timedelta

from fastapi import HTTPException
from fastapi.responses import Response

from backend.pdf import build_pdf
from backend.utils import format_inr, day_end, day_start, money, now_str, pct_change, pretty_day, range_bounds

PRODUCT_FROM = """
FROM products p
LEFT JOIN categories c ON c.id = p.category_id
LEFT JOIN subcategories sc ON sc.id = p.subcategory_id
LEFT JOIN brands b ON b.id = p.brand_id
LEFT JOIN units u ON u.id = p.unit_id
"""

PRODUCT_COLUMNS = """
SELECT p.*, c.name AS category_name, sc.name AS subcategory_name,
       b.name AS brand_name, u.name AS unit_name, u.short_name AS unit_short
""" + PRODUCT_FROM


async def log_activity(db, user_id, action, entity, entity_id, details):
    await db.insert(
        "INSERT INTO activity_logs (user_id, action, entity, entity_id, details, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        (user_id, action, entity, entity_id, details[:240], now_str()),
    )


async def load_settings(db) -> dict:
    rows = await db.query('SELECT "key" AS k, value FROM settings')
    data = {row["k"]: row["value"] for row in rows}
    if "tax_rate" in data:
        try:
            data["tax_rate"] = float(data["tax_rate"])
        except (TypeError, ValueError):
            data["tax_rate"] = 0
    return data


async def scalar(db, sql, params=()) -> float:
    row = await db.query_one(sql, params)
    if not row:
        return 0.0
    return float(list(row.values())[0] or 0)


def decorate_product(row: dict, today: str) -> dict:
    item = dict(row)
    stock = float(item.get("stock") or 0)
    minimum = float(item.get("min_stock") or 0)
    expiry = item.get("expiry_date") or ""
    expired = bool(expiry and expiry < today)
    if expired:
        status = "expired"
    elif stock <= 0:
        status = "out"
    elif minimum and stock <= minimum:
        status = "low"
    else:
        status = "in_stock"
    item["status"] = status
    item["expired"] = expired
    return item


def visible_product(row: dict, role: str) -> dict:
    if role == "cashier":
        row = dict(row)
        row.pop("cost", None)
    return row


async def business_today(db) -> date:
    real = datetime.now().date()
    row = await db.query_one(
        "SELECT COUNT(*) AS c FROM sales WHERE sold_at >= ?",
        (f"{real.year}-01-01 00:00:00",),
    )
    if row and row["c"]:
        return real
    row = await db.query_one("SELECT MAX(substr(sold_at, 1, 10)) AS m FROM sales")
    if row and row["m"]:
        return datetime.strptime(row["m"], "%Y-%m-%d").date()
    return real


def _store(store_id, column="store_id"):
    if store_id:
        return f" AND {column} = ?", [int(store_id)]
    return "", []


async def _sum_between(db, sql, start: date, end: date, store_id=None, column="store_id"):
    extra, params = _store(store_id, column)
    return await scalar(db, sql + extra, [day_start(start), day_end(end), *params])


async def build_dashboard(db, range_key: str, store_id, today: date):
    try:
        bounds = range_bounds(range_key, today)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    start, end = bounds["start"], bounds["end"]
    prev_start, prev_end = bounds["prev_start"], bounds["prev_end"]

    async def sales_total(a, b):
        return await _sum_between(
            db,
            "SELECT COALESCE(SUM(total), 0) FROM sales WHERE sold_at >= ? AND sold_at <= ?",
            a,
            b,
            store_id,
        )

    async def sales_count(a, b):
        return await _sum_between(
            db,
            "SELECT COUNT(*) FROM sales WHERE sold_at >= ? AND sold_at <= ?",
            a,
            b,
            store_id,
        )

    async def sale_return_total(a, b):
        extra, params = _store(store_id, "s.store_id")
        return await scalar(
            db,
            "SELECT COALESCE(SUM(r.total), 0) FROM sale_returns r JOIN sales s ON s.id = r.sale_id "
            "WHERE r.returned_at >= ? AND r.returned_at <= ?" + extra,
            [day_start(a), day_end(b), *params],
        )

    async def purchase_total(a, b):
        return await _sum_between(
            db,
            "SELECT COALESCE(SUM(total), 0) FROM purchases WHERE purchased_at >= ? AND purchased_at <= ?",
            a,
            b,
            store_id,
        )

    async def purchase_return_total(a, b):
        extra, params = _store(store_id, "p.store_id")
        return await scalar(
            db,
            "SELECT COALESCE(SUM(r.total), 0) FROM purchase_returns r JOIN purchases p ON p.id = r.purchase_id "
            "WHERE r.returned_at >= ? AND r.returned_at <= ?" + extra,
            [day_start(a), day_end(b), *params],
        )

    async def expense_total(a, b):
        return await _sum_between(
            db,
            "SELECT COALESCE(SUM(amount), 0) FROM expenses WHERE spent_at >= ? AND spent_at <= ?",
            a,
            b,
            store_id,
        )

    async def due_total(a, b):
        return await _sum_between(
            db,
            "SELECT COALESCE(SUM(total - amount_paid), 0) FROM sales "
            "WHERE status IN ('due', 'partial') AND sold_at >= ? AND sold_at <= ?",
            a,
            b,
            store_id,
        )

    async def profit_total(a, b):
        extra, params = _store(store_id, "s.store_id")
        net = await scalar(
            db,
            "SELECT COALESCE(SUM(subtotal - discount_amount), 0) FROM sales s "
            "WHERE sold_at >= ? AND sold_at <= ?" + extra,
            [day_start(a), day_end(b), *params],
        )
        cogs = await scalar(
            db,
            "SELECT COALESCE(SUM(si.cost * si.qty), 0) FROM sale_items si JOIN sales s ON s.id = si.sale_id "
            "WHERE s.sold_at >= ? AND s.sold_at <= ?" + extra,
            [day_start(a), day_end(b), *params],
        )
        ret_net = await scalar(
            db,
            "SELECT COALESCE(SUM(r.subtotal), 0) FROM sale_returns r JOIN sales s ON s.id = r.sale_id "
            "WHERE r.returned_at >= ? AND r.returned_at <= ?" + extra,
            [day_start(a), day_end(b), *params],
        )
        ret_cogs = await scalar(
            db,
            "SELECT COALESCE(SUM(ri.cost * ri.qty), 0) FROM sale_return_items ri "
            "JOIN sale_returns r ON r.id = ri.return_id JOIN sales s ON s.id = r.sale_id "
            "WHERE r.returned_at >= ? AND r.returned_at <= ?" + extra,
            [day_start(a), day_end(b), *params],
        )
        return money(net - ret_net - (cogs - ret_cogs))

    def card(current, previous):
        return {"value": money(current), "change": pct_change(current, previous)}

    sales_now, sales_prev = await sales_total(start, end), await sales_total(prev_start, prev_end)
    sret_now, sret_prev = await sale_return_total(start, end), await sale_return_total(prev_start, prev_end)
    pur_now, pur_prev = await purchase_total(start, end), await purchase_total(prev_start, prev_end)
    pret_now, pret_prev = await purchase_return_total(start, end), await purchase_return_total(prev_start, prev_end)
    profit_now, profit_prev = await profit_total(start, end), await profit_total(prev_start, prev_end)
    due_now, due_prev = await due_total(start, end), await due_total(prev_start, prev_end)
    exp_now, exp_prev = await expense_total(start, end), await expense_total(prev_start, prev_end)
    orders_now = await sales_count(start, end)
    orders_today = await sales_count(today, today)

    chart = await _chart(db, bounds, store_id)
    top = await _top_selling(db, start, end, prev_start, prev_end, store_id)
    low = await db.query(
        "SELECT id, name, sku, stock, min_stock FROM products "
        "WHERE active = 1 AND min_stock > 0 AND stock <= min_stock "
        "ORDER BY (stock / min_stock) ASC, stock ASC LIMIT 5"
    )
    recent = await _recent_sales(db, store_id)
    overview = await _customer_overview(db, start, end, prev_start, prev_end, store_id)
    expired = await db.query(
        "SELECT id, name, sku, stock, expiry_date FROM products "
        "WHERE active = 1 AND expiry_date IS NOT NULL AND expiry_date < ? ORDER BY expiry_date LIMIT 5",
        (today.isoformat(),),
    )
    soon_day = (today + timedelta(days=30)).isoformat()
    expiring = await db.query(
        "SELECT id, name, sku, stock, expiry_date FROM products "
        "WHERE active = 1 AND expiry_date IS NOT NULL AND expiry_date >= ? AND expiry_date <= ? "
        "ORDER BY expiry_date LIMIT 5",
        (today.isoformat(), soon_day),
    )
    notifications = []
    for item in low:
        notifications.append(
            {
                "type": "low",
                "title": item["name"],
                "body": f"Only { _qty(item['stock']) } left, minimum is { _qty(item['min_stock']) }",
            }
        )
    for item in expired:
        notifications.append(
            {"type": "expired", "title": item["name"], "body": f"Expired {item['expiry_date']}"}
        )
    for item in expiring:
        notifications.append(
            {"type": "expiring", "title": item["name"], "body": f"Expires {item['expiry_date']}"}
        )
    return {
        "range": {
            "key": bounds["key"],
            "start": start.isoformat(),
            "end": end.isoformat(),
            "label": bounds["label"],
            "comparison": bounds["comparison"],
        },
        "orders_today": int(orders_today),
        "kpis": {
            "sales": card(sales_now, sales_prev),
            "sales_return": card(sret_now, sret_prev),
            "purchase": card(pur_now, pur_prev),
            "purchase_return": card(pret_now, pret_prev),
        },
        "stats": {
            "profit": card(profit_now, profit_prev),
            "invoice_due": card(due_now, due_prev),
            "expenses": card(exp_now, exp_prev),
            "payment_returns": card(sret_now, sret_prev),
        },
        "chart": chart,
        "overall": {
            "suppliers": int(await scalar(db, "SELECT COUNT(*) FROM suppliers WHERE active = 1")),
            "customers": int(await scalar(db, "SELECT COUNT(*) FROM customers WHERE active = 1")),
            "orders": int(orders_now),
        },
        "customers_overview": overview,
        "top_selling": top,
        "low_stock": [dict(row) for row in low],
        "recent_sales": recent,
        "alert": dict(low[0]) if low else None,
        "notifications": notifications[:8],
    }


def _qty(value) -> str:
    number = float(value or 0)
    return str(int(number)) if number.is_integer() else f"{number:.2f}"


async def _daily(db, table, column, amount, start, end, store_id):
    extra, params = _store(store_id)
    rows = await db.query(
        f"SELECT substr({column}, 1, 10) AS d, COALESCE(SUM({amount}), 0) AS v FROM {table} "
        f"WHERE {column} >= ? AND {column} <= ?" + extra + f" GROUP BY substr({column}, 1, 10)",
        [day_start(start), day_end(end), *params],
    )
    return {row["d"]: float(row["v"]) for row in rows}


async def _chart(db, bounds, store_id):
    start, end = bounds["start"], bounds["end"]
    key = bounds["key"]
    if key == "1d":
        extra, params = _store(store_id)
        sales_rows = await db.query(
            "SELECT substr(sold_at, 12, 2) AS h, COALESCE(SUM(total), 0) AS v FROM sales "
            "WHERE sold_at >= ? AND sold_at <= ?" + extra + " GROUP BY substr(sold_at, 12, 2)",
            [day_start(start), day_end(end), *params],
        )
        purchase_rows = await db.query(
            "SELECT substr(purchased_at, 12, 2) AS h, COALESCE(SUM(total), 0) AS v FROM purchases "
            "WHERE purchased_at >= ? AND purchased_at <= ?" + extra + " GROUP BY substr(purchased_at, 12, 2)",
            [day_start(start), day_end(end), *params],
        )
        sales_map = {row["h"]: float(row["v"]) for row in sales_rows}
        purchase_map = {row["h"]: float(row["v"]) for row in purchase_rows}
        labels, sales, purchase = [], [], []
        for hour in range(8, 21):
            key_h = f"{hour:02d}"
            suffix = "am" if hour < 12 else "pm"
            shown = hour if hour <= 12 else hour - 12
            if shown == 0:
                shown = 12
            labels.append(f"{shown}{suffix}")
            sales.append(money(sales_map.get(key_h, 0)))
            purchase.append(money(purchase_map.get(key_h, 0)))
        return {"labels": labels, "sales": sales, "purchase": purchase}

    sales_map = await _daily(db, "sales", "sold_at", "total", start, end, store_id)
    purchase_map = await _daily(db, "purchases", "purchased_at", "total", start, end, store_id)
    labels, sales, purchase = [], [], []
    if key in {"1w", "1m"}:
        day = start
        while day <= end:
            iso = day.isoformat()
            labels.append(day.strftime("%d %b"))
            sales.append(money(sales_map.get(iso, 0)))
            purchase.append(money(purchase_map.get(iso, 0)))
            day += timedelta(days=1)
    elif key == "3m":
        day = start
        while day <= end:
            week_end = min(end, day + timedelta(days=6))
            cursor = day
            sale_sum = purchase_sum = 0
            while cursor <= week_end:
                sale_sum += sales_map.get(cursor.isoformat(), 0)
                purchase_sum += purchase_map.get(cursor.isoformat(), 0)
                cursor += timedelta(days=1)
            labels.append(day.strftime("%d %b"))
            sales.append(money(sale_sum))
            purchase.append(money(purchase_sum))
            day = week_end + timedelta(days=1)
    else:
        year, month = start.year, start.month
        while (year, month) <= (end.year, end.month):
            prefix = f"{year:04d}-{month:02d}"
            labels.append(datetime(year, month, 1).strftime("%b"))
            sales.append(money(sum(value for day, value in sales_map.items() if day.startswith(prefix))))
            purchase.append(money(sum(value for day, value in purchase_map.items() if day.startswith(prefix))))
            month += 1
            if month == 13:
                year, month = year + 1, 1
    return {"labels": labels, "sales": sales, "purchase": purchase}


async def _top_selling(db, start, end, prev_start, prev_end, store_id):
    extra, params = _store(store_id, "s.store_id")

    async def pull(a, b):
        rows = await db.query(
            "SELECT p.id, p.name, p.sku, c.name AS category, SUM(si.qty) AS qty, SUM(si.total) AS revenue "
            "FROM sale_items si JOIN sales s ON s.id = si.sale_id JOIN products p ON p.id = si.product_id "
            "LEFT JOIN categories c ON c.id = p.category_id "
            "WHERE s.sold_at >= ? AND s.sold_at <= ?" + extra + " GROUP BY p.id ORDER BY qty DESC LIMIT 5",
            [day_start(a), day_end(b), *params],
        )
        return rows

    current = await pull(start, end)
    previous_rows = await db.query(
        "SELECT p.id, SUM(si.qty) AS qty FROM sale_items si JOIN sales s ON s.id = si.sale_id "
        "JOIN products p ON p.id = si.product_id WHERE s.sold_at >= ? AND s.sold_at <= ?"
        + extra
        + " GROUP BY p.id",
        [day_start(prev_start), day_end(prev_end), *params],
    )
    previous = {row["id"]: float(row["qty"]) for row in previous_rows}
    items = []
    for row in current:
        qty = float(row["qty"] or 0)
        items.append(
            {
                "id": row["id"],
                "name": row["name"],
                "sku": row["sku"],
                "category": row["category"],
                "qty": qty,
                "revenue": money(row["revenue"] or 0),
                "change": pct_change(qty, previous.get(row["id"], 0)),
            }
        )
    return items


async def _recent_sales(db, store_id):
    extra, params = _store(store_id, "s.store_id")
    rows = await db.query(
        "SELECT s.id, s.reference, s.total, s.sold_at, s.status, s.payment_method, "
        "(SELECT p.name FROM sale_items si JOIN products p ON p.id = si.product_id "
        " WHERE si.sale_id = s.id ORDER BY si.id LIMIT 1) AS product_name, "
        "(SELECT c.name FROM sale_items si JOIN products p ON p.id = si.product_id "
        " LEFT JOIN categories c ON c.id = p.category_id WHERE si.sale_id = s.id ORDER BY si.id LIMIT 1) AS category "
        "FROM sales s WHERE 1 = 1" + extra + " ORDER BY s.sold_at DESC, s.id DESC LIMIT 5",
        params,
    )
    return [dict(row) for row in rows]


async def _customer_overview(db, start, end, prev_start, prev_end, store_id):
    extra, params = _store(store_id, "s.store_id")
    begin, finish = day_start(start), day_end(end)
    prev_begin, prev_finish = day_start(prev_start), day_end(prev_end)
    rows = await db.query(
        "SELECT customer_id, MIN(sold_at) AS first_at, "
        "SUM(CASE WHEN sold_at >= ? AND sold_at <= ? THEN 1 ELSE 0 END) AS in_range, "
        "SUM(CASE WHEN sold_at >= ? AND sold_at <= ? THEN 1 ELSE 0 END) AS in_prev "
        "FROM sales s WHERE customer_id IS NOT NULL" + extra + " GROUP BY customer_id",
        [begin, finish, prev_begin, prev_finish, *params],
    )
    first = returning = prev_first = prev_returning = 0
    for row in rows:
        if row["in_range"]:
            if row["first_at"] >= begin:
                first += 1
            else:
                returning += 1
        if row["in_prev"]:
            if row["first_at"] >= prev_begin:
                prev_first += 1
            else:
                prev_returning += 1
    return {
        "first_time": first,
        "returning": returning,
        "first_change": pct_change(first, prev_first),
        "return_change": pct_change(returning, prev_returning),
    }


async def build_report(db, kind: str, start: date, end: date, store_id, settings: dict):
    report = await _build_report(db, kind, start, end, store_id, settings)
    report["currency"] = settings.get("currency") or "INR"
    return report


async def _build_report(db, kind: str, start: date, end: date, store_id, settings: dict):
    if kind not in {"sales", "purchases", "inventory", "profit"}:
        raise HTTPException(status_code=404, detail="Unknown report")
    company = settings.get("company_name", "Nexora")
    subtitle = f"{company} · {pretty_day(start)} to {pretty_day(end)}"
    if kind == "inventory":
        rows = await db.query(
            "SELECT p.name, p.sku, c.name AS category, p.stock, p.min_stock, p.cost, p.price, "
            "ROUND(p.stock * p.cost, 2) AS stock_value "
            + PRODUCT_FROM
            + " WHERE p.active = 1 ORDER BY p.name"
        )
        stock_value = sum(float(row["stock_value"] or 0) for row in rows)
        low = sum(1 for row in rows if float(row["min_stock"] or 0) and float(row["stock"]) <= float(row["min_stock"]))
        return {
            "title": "Inventory report",
            "subtitle": f"{company} · on-hand stock",
            "summary": [
                {"label": "Products", "value": len(rows)},
                {"label": "Stock value at cost", "value": money(stock_value)},
                {"label": "Low or out", "value": low},
            ],
            "columns": [
                {"key": "name", "label": "Product"},
                {"key": "sku", "label": "SKU"},
                {"key": "category", "label": "Category"},
                {"key": "stock", "label": "Stock"},
                {"key": "min_stock", "label": "Minimum"},
                {"key": "cost", "label": "Cost"},
                {"key": "price", "label": "Price"},
                {"key": "stock_value", "label": "Stock value"},
            ],
            "rows": [dict(row) for row in rows],
        }
    if kind == "sales":
        extra, params = _store(store_id)
        rows = await db.query(
            "SELECT s.sold_at, s.reference, COALESCE(cu.name, 'Walk-in') AS customer, s.payment_method, "
            "s.status, s.subtotal, s.discount_amount, s.tax_amount, s.total "
            "FROM sales s LEFT JOIN customers cu ON cu.id = s.customer_id "
            "WHERE s.sold_at >= ? AND s.sold_at <= ?" + extra + " ORDER BY s.sold_at DESC LIMIT 1000",
            [day_start(start), day_end(end), *params],
        )
        total = sum(float(row["total"] or 0) for row in rows)
        return {
            "title": "Sales report",
            "subtitle": subtitle,
            "summary": [
                {"label": "Tickets", "value": len(rows)},
                {"label": "Total sales", "value": money(total)},
            ],
            "columns": [
                {"key": "sold_at", "label": "Date"},
                {"key": "reference", "label": "Reference"},
                {"key": "customer", "label": "Customer"},
                {"key": "payment_method", "label": "Payment"},
                {"key": "status", "label": "Status"},
                {"key": "subtotal", "label": "Subtotal"},
                {"key": "discount_amount", "label": "Discount"},
                {"key": "tax_amount", "label": "Tax"},
                {"key": "total", "label": "Total"},
            ],
            "rows": [dict(row) for row in rows],
        }
    if kind == "purchases":
        extra, params = _store(store_id)
        rows = await db.query(
            "SELECT p.purchased_at, p.reference, su.name AS supplier, p.status, p.subtotal, p.tax_amount, p.total "
            "FROM purchases p LEFT JOIN suppliers su ON su.id = p.supplier_id "
            "WHERE p.purchased_at >= ? AND p.purchased_at <= ?" + extra + " ORDER BY p.purchased_at DESC LIMIT 1000",
            [day_start(start), day_end(end), *params],
        )
        total = sum(float(row["total"] or 0) for row in rows)
        return {
            "title": "Purchase report",
            "subtitle": subtitle,
            "summary": [
                {"label": "Bills", "value": len(rows)},
                {"label": "Total purchases", "value": money(total)},
            ],
            "columns": [
                {"key": "purchased_at", "label": "Date"},
                {"key": "reference", "label": "Reference"},
                {"key": "supplier", "label": "Supplier"},
                {"key": "status", "label": "Status"},
                {"key": "subtotal", "label": "Subtotal"},
                {"key": "tax_amount", "label": "Tax"},
                {"key": "total", "label": "Total"},
            ],
            "rows": [dict(row) for row in rows],
        }

    extra, params = _store(store_id, "s.store_id")
    sold = await db.query(
        "SELECT si.product_id, p.name, p.sku, si.qty, si.cost, si.total, s.subtotal AS sale_subtotal, s.discount_amount "
        "FROM sale_items si JOIN sales s ON s.id = si.sale_id JOIN products p ON p.id = si.product_id "
        "WHERE s.sold_at >= ? AND s.sold_at <= ?" + extra,
        [day_start(start), day_end(end), *params],
    )
    returned = await db.query(
        "SELECT ri.product_id, p.name, p.sku, ri.qty, ri.cost, ri.total "
        "FROM sale_return_items ri JOIN sale_returns r ON r.id = ri.return_id "
        "JOIN sales s ON s.id = r.sale_id JOIN products p ON p.id = ri.product_id "
        "WHERE r.returned_at >= ? AND r.returned_at <= ?" + extra,
        [day_start(start), day_end(end), *params],
    )
    bucket: dict[int, dict] = {}

    def slot(pid, name, sku):
        return bucket.setdefault(pid, {"name": name, "sku": sku, "qty": 0.0, "net_sales": 0.0, "cogs": 0.0})

    for row in sold:
        item = slot(row["product_id"], row["name"], row["sku"])
        share = (float(row["total"]) / float(row["sale_subtotal"])) if row["sale_subtotal"] else 0
        item["qty"] += float(row["qty"])
        item["net_sales"] += float(row["total"]) - float(row["discount_amount"] or 0) * share
        item["cogs"] += float(row["cost"]) * float(row["qty"])
    for row in returned:
        item = slot(row["product_id"], row["name"], row["sku"])
        item["qty"] -= float(row["qty"])
        item["net_sales"] -= float(row["total"])
        item["cogs"] -= float(row["cost"]) * float(row["qty"])
    rows = []
    for item in bucket.values():
        gross = item["net_sales"] - item["cogs"]
        margin = (gross / item["net_sales"] * 100) if item["net_sales"] else 0
        rows.append(
            {
                "name": item["name"],
                "sku": item["sku"],
                "qty": money(item["qty"]),
                "net_sales": money(item["net_sales"]),
                "cogs": money(item["cogs"]),
                "gross_profit": money(gross),
                "margin": round(margin, 1),
            }
        )
    rows.sort(key=lambda row: row["gross_profit"], reverse=True)
    expenses = await expense_total_simple(db, start, end, store_id)
    net_sales = money(sum(row["net_sales"] for row in rows))
    cogs = money(sum(row["cogs"] for row in rows))
    gross = money(net_sales - cogs)
    return {
        "title": "Profit report",
        "subtitle": subtitle,
        "summary": [
            {"label": "Net sales", "value": net_sales},
            {"label": "Cost of goods", "value": cogs},
            {"label": "Gross profit", "value": gross},
            {"label": "Expenses", "value": money(expenses)},
            {"label": "Net profit", "value": money(gross - expenses)},
        ],
        "columns": [
            {"key": "name", "label": "Product"},
            {"key": "sku", "label": "SKU"},
            {"key": "qty", "label": "Qty"},
            {"key": "net_sales", "label": "Net sales"},
            {"key": "cogs", "label": "COGS"},
            {"key": "gross_profit", "label": "Gross profit"},
            {"key": "margin", "label": "Margin %"},
        ],
        "rows": rows,
    }


async def expense_total_simple(db, start, end, store_id):
    return await _sum_between(
        db,
        "SELECT COALESCE(SUM(amount), 0) FROM expenses WHERE spent_at >= ? AND spent_at <= ?",
        start,
        end,
        store_id,
    )


MONEY_KEYS = {"cost", "price", "stock_value", "subtotal", "discount_amount", "tax_amount", "total", "net_sales", "cogs", "gross_profit"}
MONEY_SUMMARY = {"Stock value at cost", "Total sales", "Total purchases", "Net sales", "Cost of goods", "Gross profit", "Expenses", "Net profit"}


def report_csv(report: dict) -> Response:
    code = report.get("currency") or "INR"
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow([f"{c['label']} ({code})" if c["key"] in MONEY_KEYS else c["label"] for c in report["columns"]])
    for row in report["rows"]:
        writer.writerow([row.get(column["key"], "") for column in report["columns"]])
    filename = report["title"].lower().replace(" ", "-") + ".csv"
    # utf-8 with a BOM so Excel reads the file correctly
    return Response(
        content=buffer.getvalue().encode("utf-8-sig"),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


def report_pdf(report: dict) -> Response:
    # The PDF writer uses the built-in Helvetica font, which has no rupee glyph, so amounts use "Rs."
    def show(value, money_value=False):
        if isinstance(value, (int, float)) and not isinstance(value, bool) and (money_value or isinstance(value, float)):
            text = format_inr(value)
            return "Rs. " + text if money_value else text
        return str(value)

    headers = [column["label"] for column in report["columns"]]
    body = [
        [show(row.get(column["key"], ""), column["key"] in MONEY_KEYS) for column in report["columns"]]
        for row in report["rows"][:350]
    ]
    summary = [(item["label"], show(item["value"], item["label"] in MONEY_SUMMARY)) for item in report["summary"]]
    subtitle = report["subtitle"] + " · Amounts in Indian Rupees (Rs.)"
    payload = build_pdf(report["title"], subtitle, summary, headers, body)
    filename = report["title"].lower().replace(" ", "-") + ".pdf"
    return Response(
        content=payload,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
