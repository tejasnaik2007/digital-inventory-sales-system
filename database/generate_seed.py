#!/usr/bin/env python3
"""Build database/seed.sql and the matching D1 migration. Deterministic."""

from __future__ import annotations

import calendar
import hashlib
import random
from collections import defaultdict
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "seed.sql"
MIGRATION = ROOT / "migrations" / "0002_seed.sql"
ROUNDS = 50_000


def hash_password(password: str, salt: bytes) -> str:
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, ROUNDS)
    return f"pbkdf2_sha256${ROUNDS}${salt.hex()}${digest.hex()}"


def q(value) -> str:
    if value is None:
        return "NULL"
    if isinstance(value, bool):
        return "1" if value else "0"
    if isinstance(value, int) and not isinstance(value, bool):
        return str(value)
    if isinstance(value, float):
        return f"{value:.2f}"
    return "'" + str(value).replace("'", "''") + "'"


def money(value: float) -> float:
    return round(value + 1e-9, 2)


def main() -> None:
    rng = random.Random(42)
    statements: list[str] = ["-- Demo data for Nexora POS. Applied once on an empty database."]

    users = [
        (1, "Alex Morgan", "admin@demo.com", "Admin@123", "admin", "(512) 555-0100", "2025-06-01 09:00:00"),
        (2, "Jordan Blake", "manager@demo.com", "Manager@123", "manager", "(512) 555-0108", "2025-06-02 09:00:00"),
        (3, "Sam Rivera", "cashier@demo.com", "Cashier@123", "cashier", "(512) 555-0114", "2025-06-03 09:00:00"),
    ]
    for user in users:
        uid, name, email, password, role, phone, created = user
        digest = hash_password(password, f"nexora-user-{uid}".encode()[:16].ljust(16, b"x"))
        statements.append(
            "INSERT INTO users (id, name, email, password_hash, role, phone, active, created_at) "
            f"VALUES ({uid}, {q(name)}, {q(email)}, {q(digest)}, {q(role)}, {q(phone)}, 1, {q(created)})"
        )

    statements.append(
        "INSERT INTO stores (id, name, code, address, phone, active) VALUES "
        "(1, 'Freshmart', 'FM-AUSTIN', '418 Market Street, Austin, TX 78701', '(512) 555-0148', 1),"
        "(2, 'Harbor Outlet', 'HB-DOCK', '90 Pier Avenue, Austin, TX 78702', '(512) 555-0172', 1)"
    )
    settings = {
        "company_name": "Freshmart",
        "legal_name": "Freshmart Retail LLC",
        "address": "418 Market Street, Austin, TX 78701",
        "phone": "(512) 555-0148",
        "email": "hello@freshmart.demo",
        "currency": "USD",
        "currency_symbol": "$",
        "tax_rate": "8",
        "receipt_footer": "Thank you for shopping at Freshmart. Returns within 14 days with this receipt.",
    }
    for key, value in settings.items():
        statements.append(f'INSERT INTO settings ("key", value) VALUES ({q(key)}, {q(value)})')

    categories = [
        (1, "Electronics", "Devices, cables, and computing gear"),
        (2, "Home & Kitchen", "Appliances and household goods"),
        (3, "Grocery", "Pantry, drinks, and chilled food"),
        (4, "Personal Care", "Skin, hair, and daily care"),
        (5, "Office", "Paper, pens, and desk supplies"),
    ]
    for cid, name, desc in categories:
        statements.append(
            f"INSERT INTO categories (id, name, description, active) VALUES ({cid}, {q(name)}, {q(desc)}, 1)"
        )
    subcategories = [
        (1, 1, "Cables & Power"),
        (2, 1, "Audio"),
        (3, 1, "Wearables"),
        (4, 1, "Computing"),
        (5, 2, "Appliances"),
        (6, 2, "Bedding"),
        (7, 3, "Beverages"),
        (8, 3, "Pantry"),
        (9, 4, "Skin & Hair"),
        (10, 5, "Supplies"),
    ]
    for sid, cid, name in subcategories:
        statements.append(
            f"INSERT INTO subcategories (id, category_id, name, active) VALUES ({sid}, {cid}, {q(name)}, 1)"
        )
    brands = [(1, "Northpeak"), (2, "Lumen"), (3, "Harbor & Home"), (4, "Field & Grain"), (5, "Pureleaf"), (6, "Deskline")]
    for bid, name in brands:
        statements.append(f"INSERT INTO brands (id, name, active) VALUES ({bid}, {q(name)}, 1)")
    units = [(1, "Piece", "pc"), (2, "Box", "box"), (3, "Pack", "pk"), (4, "Kilogram", "kg"), (5, "Liter", "L")]
    for uid, name, short in units:
        statements.append(
            f"INSERT INTO units (id, name, short_name, active) VALUES ({uid}, {q(name)}, {q(short)}, 1)"
        )

    # id, name, cat, sub, brand, unit, price, cost, end, min, expiry, weight, description
    raw_products = [
        (1, "USB-C Charger Cable", 1, 1, 1, 1, 18, 6.50, 4, 15, None, 14, "Braided 2m cable rated for 60W."),
        (2, "Wireless Earbuds Pro", 1, 2, 2, 1, 79, 34, 26, 8, None, 8, "Noise-isolating buds with a charging case."),
        (3, "Smart Watch Series 9", 1, 3, 2, 1, 399, 214, 11, 6, None, 4, "Aluminum case, health sensors, two-day battery."),
        (4, "Bluetooth Speaker Mini", 1, 2, 1, 1, 49, 21, 6, 12, None, 6, "Pocket speaker, IPX5, 12-hour playtime."),
        (5, "65W GaN Charger", 1, 1, 1, 1, 39, 15.50, 34, 10, None, 7, "Two-port compact charger for phones and laptops."),
        (6, "Laptop Sleeve 14 inch", 1, 4, 3, 1, 29, 11, 18, 6, None, 3, "Padded sleeve with a front pocket."),
        (7, "Noise-Cancel Headphones", 1, 2, 2, 1, 189, 96, 9, 5, None, 3, "Over-ear ANC headphones, 30-hour battery."),
        (8, "Portable SSD 1TB", 1, 4, 1, 1, 129, 74, 3, 8, None, 3, "USB-C portable drive, 1TB."),
        (9, "Robot Vacuum Cleaner", 2, 5, 3, 1, 349, 188, 5, 8, None, 3, "Self-docking robot vacuum for hard floors and rugs."),
        (10, "Air Fryer 5.8L", 2, 5, 3, 1, 119, 63, 14, 4, None, 3, "Family-size air fryer with eight presets."),
        (11, "Glass Meal Prep Set", 2, 5, 3, 2, 32, 12.50, 27, 8, None, 3, "Five glass containers with locking lids."),
        (12, "LED Desk Lamp", 2, 5, 2, 1, 42, 17, 2, 10, None, 2, "Dimmable lamp with a warm-to-cool range."),
        (13, "Cotton Sheet Set Queen", 2, 6, 3, 1, 54, 23, 16, 6, None, 2, "Percale queen sheet set in oat."),
        (14, "Organic Arabica Coffee", 3, 8, 4, 4, 24, 11, 22, 10, "2027-04-15", 6, "Whole bean, 1kg, medium roast."),
        (15, "Almond Milk 1L", 3, 7, 4, 5, 4.50, 2.10, 9, 18, "2026-12-20", 5, "Unsweetened almond milk."),
        (16, "Greek Yogurt 500g", 3, 7, 4, 1, 3.80, 1.55, 6, 12, "2026-11-18", 4, "Plain Greek yogurt cup."),
        (17, "Sparkling Water 12pk", 3, 7, 4, 3, 8.50, 3.40, 31, 10, "2027-06-01", 5, "Unflavored sparkling water, 12 cans."),
        (18, "Dark Chocolate 70%", 3, 8, 4, 1, 3.20, 1.15, 28, 12, "2026-10-02", 4, "70 percent cacao bar."),
        (19, "Extra Virgin Olive Oil", 3, 8, 5, 5, 14, 6.80, 19, 8, "2027-08-01", 3, "Cold-pressed olive oil, 750ml."),
        (20, "Vitamin C Serum", 4, 9, 5, 1, 28, 9.50, 4, 10, "2026-12-01", 2, "15 percent vitamin C serum, 30ml."),
        (21, "Herbal Shampoo 400ml", 4, 9, 5, 1, 12, 4.40, 28, 8, "2027-05-01", 3, "Daily shampoo for all hair types."),
        (22, "Mineral Sunscreen SPF50", 4, 9, 5, 1, 16, 6.20, 1, 8, "2026-08-15", 2, "Face sunscreen, 50ml."),
        (23, "A4 Copy Paper Ream", 5, 10, 6, 2, 7.50, 3.10, 64, 16, None, 4, "500-sheet 80gsm ream."),
        (24, "Gel Pen Box of 12", 5, 10, 6, 2, 9, 3.40, 37, 12, None, 3, "Black gel pens, box of 12."),
    ]
    products = []
    for row in raw_products:
        products.append(
            {
                "id": row[0],
                "name": row[1],
                "category_id": row[2],
                "subcategory_id": row[3],
                "brand_id": row[4],
                "unit_id": row[5],
                "price": row[6],
                "cost": row[7],
                "end": row[8],
                "min": row[9],
                "expiry": row[10],
                "weight": row[11],
                "description": row[12],
                "sku": f"NX-{1000 + row[0]}",
                "barcode": f"NX{1000 + row[0]}",
            }
        )
    by_id = {p["id"]: p for p in products}

    suppliers = [
        (1, "Northpeak Distribution", "Northpeak", "orders@northpeak.demo", "(312) 555-0181", "200 W Kinzie St, Chicago, IL"),
        (2, "Lumen Wholesale", "Lumen", "desk@lumen.demo", "(206) 555-0144", "88 Pine St, Seattle, WA"),
        (3, "Harbor Supply Co.", "Harbor & Home", "hello@harborsupply.demo", "(503) 555-0190", "14 Dock St, Portland, OR"),
        (4, "Field & Grain Foods", "Field & Grain", "sales@fieldgrain.demo", "(415) 555-0166", "640 Valencia St, San Francisco, CA"),
        (5, "Pureleaf Labs", "Pureleaf", "care@pureleaf.demo", "(720) 555-0133", "77 Blake St, Denver, CO"),
        (6, "Deskline Paper Co.", "Deskline", "paper@deskline.demo", "(404) 555-0120", "9 Peachtree Rd, Atlanta, GA"),
    ]
    for row in suppliers:
        statements.append(
            "INSERT INTO suppliers (id, name, company, email, phone, address, active, created_at) VALUES "
            f"({row[0]}, {q(row[1])}, {q(row[2])}, {q(row[3])}, {q(row[4])}, {q(row[5])}, 1, '2025-06-01 10:00:00')"
        )
    customers = [
        (1, "Priya Shah", "priya.shah@example.com", "(512) 555-2101", "12 Elm St, Austin, TX"),
        (2, "Diego Alvarez", "diego.alvarez@example.com", "(512) 555-2102", "88 Rio Grande, Austin, TX"),
        (3, "Elena Rossi", "elena.rossi@example.com", "(512) 555-2103", "4 Barton Springs, Austin, TX"),
        (4, "Noah Williams", "noah.williams@example.com", "(512) 555-2104", "901 Lamar Blvd, Austin, TX"),
        (5, "Mina Cho", "mina.cho@example.com", "(512) 555-2105", "55 East Ave, Austin, TX"),
        (6, "Owen Clark", "owen.clark@example.com", "(737) 555-2106", "18 South Congress, Austin, TX"),
        (7, "Sofia Martins", "sofia.martins@example.com", "(737) 555-2107", "300 W 6th, Austin, TX"),
        (8, "Liam Patel", "liam.patel@example.com", "(737) 555-2108", "71 Guadalupe, Austin, TX"),
        (9, "Ava Brooks", "ava.brooks@example.com", "(512) 555-2109", "16 Rainey St, Austin, TX"),
        (10, "Hugo Nguyen", "hugo.nguyen@example.com", "(512) 555-2110", "220 Airport Blvd, Austin, TX"),
        (11, "Chloe Adams", "chloe.adams@example.com", "(512) 555-2111", "9 Duval St, Austin, TX"),
        (12, "Ethan Walker", "ethan.walker@example.com", "(512) 555-2112", "1400 E Oltorf, Austin, TX"),
        (13, "Layla Hassan", "layla.hassan@example.com", "(737) 555-2113", "2 Manor Rd, Austin, TX"),
        (14, "Ben Carter", "ben.carter@example.com", "(737) 555-2114", "77 Koenig Ln, Austin, TX"),
    ]
    for row in customers:
        statements.append(
            "INSERT INTO customers (id, name, email, phone, address, active, created_at) VALUES "
            f"({row[0]}, {q(row[1])}, {q(row[2])}, {q(row[3])}, {q(row[4])}, 1, '2025-07-01 11:00:00')"
        )

    # year, month, day_lo, day_hi, sales target, max orders, min orders
    months_2026 = [
        (1, 1, 31, 18000, 22, 8),
        (2, 1, 28, 26000, 24, 8),
        (3, 1, 31, 12000, 16, 6),
        (4, 1, 30, 22000, 22, 8),
        (5, 1, 31, 28000, 26, 8),
        (6, 1, 30, 16000, 18, 6),
        (7, 1, 31, 11000, 14, 6),
        (8, 1, 31, 20000, 20, 8),
        (9, 1, 30, 48000, 32, 10),
        (10, 1, 31, 24000, 22, 8),
        (11, 1, 30, 30000, 24, 8),
    ]
    sales = []

    def sellable(product, day: str) -> bool:
        return not product["expiry"] or day <= product["expiry"]

    def pick_product(day: str, price_min=0, price_max=10_000, avoid=()):
        pool = [p for p in products if sellable(p, day) and price_min <= p["price"] <= price_max and p["id"] not in avoid]
        if not pool:
            return None
        weights = [p["weight"] for p in pool]
        return rng.choices(pool, weights=weights, k=1)[0]

    def add_sale(day: str, target_gap: float, force_small=False):
        items = []
        chosen = set()
        if not force_small and target_gap > 700:
            hero = pick_product(day, price_min=100, avoid=chosen)
            if hero:
                items.append((hero, 1))
                chosen.add(hero["id"])
        extra = 1 if force_small else rng.choice([1, 2, 2, 3])
        for _ in range(extra):
            cap = 30 if force_small or target_gap < 80 else 10_000
            product = pick_product(day, price_max=cap, avoid=chosen)
            if not product:
                break
            chosen.add(product["id"])
            if product["price"] >= 80:
                qty = 1
            elif product["price"] >= 20:
                qty = rng.choice([1, 1, 2])
            else:
                qty = rng.choice([1, 2, 2, 3])
            items.append((product, qty))
        if not items:
            return None
        subtotal = money(sum(p["price"] * qty for p, qty in items))
        if rng.random() < 0.12 and subtotal >= 40:
            discount_type, discount_value = "percent", 10
            discount_amount = money(subtotal * 0.10)
        else:
            discount_type, discount_value, discount_amount = "fixed", 0, 0
        taxable = money(subtotal - discount_amount)
        tax_amount = money(taxable * 0.08)
        total = money(taxable + tax_amount)
        hour = rng.randint(9, 18)
        minute = rng.choice([0, 5, 12, 18, 24, 30, 36, 42, 48, 54])
        sold_at = f"{day} {hour:02d}:{minute:02d}:00"
        if rng.random() < 0.34:
            customer_id = None
        else:
            # First five customers shop more often, so the donut has returning buyers.
            weights = [5, 5, 4, 4, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1]
            customer_id = rng.choices(customers, weights=weights, k=1)[0][0]
        store_id = 1 if rng.random() < 0.78 else 2
        roll = rng.random()
        if roll < 0.62:
            payment, paid, status = "card", total, "paid"
        elif roll < 0.84:
            payment, paid, status = "cash", total, "paid"
        elif roll < 0.93:
            payment, paid, status = "upi", total, "paid"
        elif rng.random() < 0.45:
            payment, paid, status = "credit", money(total * 0.4), "partial"
        else:
            payment, paid, status = "credit", 0, "due"
        user_id = rng.choices([3, 3, 3, 2, 1], k=1)[0]
        sales.append(
            {
                "sold_at": sold_at,
                "customer_id": customer_id,
                "store_id": store_id,
                "user_id": user_id,
                "subtotal": subtotal,
                "discount_type": discount_type,
                "discount_value": discount_value,
                "discount_amount": discount_amount,
                "tax_rate": 8,
                "tax_amount": tax_amount,
                "total": total,
                "amount_paid": paid,
                "payment_method": payment,
                "status": status,
                "items": [{"product_id": p["id"], "qty": qty, "price": p["price"], "cost": p["cost"], "total": money(p["price"] * qty)} for p, qty in items],
            }
        )
        return total

    def fill_month(year, month, day_lo, day_hi, target, max_orders, min_orders):
        made = 0
        total = 0.0
        guard = 0
        while guard < 400 and made < max_orders and (total < target * 0.97 or made < min_orders):
            guard += 1
            day_num = rng.randint(day_lo, day_hi)
            day = f"{year:04d}-{month:02d}-{day_num:02d}"
            gap = target - total
            force_small = total >= target * 0.97
            added = add_sale(day, gap, force_small=force_small)
            if added is None:
                break
            if total >= target and made >= min_orders and added > gap * 1.4 and added > 400:
                sales.pop()
                break
            total += added
            made += 1

    for month, day_lo, day_hi, target, max_orders, min_orders in months_2026:
        fill_month(2026, month, day_lo, day_hi, target, max_orders, min_orders)
    # A lighter prior year so year-over-year comparisons are real.
    for month, day_lo, day_hi, target, max_orders, min_orders in months_2026:
        fill_month(2025, month, day_lo, day_hi, int(target * 0.72), max(8, max_orders - 8), max(4, min_orders - 2))
    # December 2026 is a partial month ending on the 7th, with a busy Monday the 7th.
    fill_month(2026, 12, 2, 6, 9000, 16, 6)
    fill_month(2026, 12, 7, 7, 2600, 12, 10)
    fill_month(2025, 12, 1, 7, 7000, 12, 5)

    sales.sort(key=lambda row: row["sold_at"])
    for index, sale in enumerate(sales, start=1):
        sale["id"] = index
        sale["reference"] = f"SAL-{10000 + index}"

    # A few sale returns, never against the latest day's tickets.
    returns = []
    candidates = [s for s in sales if s["sold_at"] < "2026-12-07" and s["sold_at"] >= "2026-01-01"]
    rng.shuffle(candidates)
    for sale in candidates:
        if len(returns) >= 14:
            break
        line = sale["items"][0]
        if line["qty"] < 1:
            continue
        sold_day = date.fromisoformat(sale["sold_at"][:10])
        returned = min(sold_day + timedelta(days=2), date(2026, 12, 6))
        qty = 1
        line_sub = money(line["price"] * qty)
        share = line_sub / sale["subtotal"] if sale["subtotal"] else 0
        disc = money(sale["discount_amount"] * share)
        taxable = money(line_sub - disc)
        tax = money(taxable * 0.08)
        returns.append(
            {
                "sale": sale,
                "sale_item_index": 0,
                "qty": qty,
                "price": line["price"],
                "cost": line["cost"],
                "product_id": line["product_id"],
                "taxable": taxable,
                "tax": tax,
                "total": money(taxable + tax),
                "returned_at": returned.strftime("%Y-%m-%d 15:10:00"),
                "reason": rng.choice(["Changed mind", "Defective unit", "Wrong item taken home"]),
            }
        )

    sold_units = defaultdict(lambda: defaultdict(int))
    for sale in sales:
        ym = sale["sold_at"][:7]
        for item in sale["items"]:
            sold_units[item["product_id"]][ym] += item["qty"]
    return_units = defaultdict(int)
    for ret in returns:
        return_units[ret["product_id"]] += ret["qty"]

    # Two purchase returns, folded into that month's buy.
    purchase_returns = [
        {"product_id": 11, "qty": 2, "ym": "2026-05", "at": "2026-05-18 11:00:00", "reason": "Chipped lids returned to the vendor"},
        {"product_id": 6, "qty": 1, "ym": "2026-02", "at": "2026-02-11 11:00:00", "reason": "Wrong size sleeves sent back"},
    ]
    pret_units = defaultdict(int)
    for ret in purchase_returns:
        pret_units[ret["product_id"]] += ret["qty"]

    buy_units = defaultdict(lambda: defaultdict(int))
    for product in products:
        for ym, qty in sold_units[product["id"]].items():
            buy_units[product["id"]][ym] += qty
        for ret in purchase_returns:
            if ret["product_id"] == product["id"]:
                buy_units[product["id"]][ret["ym"]] += ret["qty"]

    # Purchases grouped by month + supplier (brand).
    po_groups = defaultdict(list)
    for product in products:
        for ym, qty in buy_units[product["id"]].items():
            if qty:
                po_groups[(ym, product["brand_id"])].append((product, qty))
    purchases = []
    for (ym, supplier_id), lines in sorted(po_groups.items()):
        year, month = ym.split("-")
        items = []
        subtotal = 0.0
        for product, qty in lines:
            line_total = money(qty * product["cost"])
            subtotal += line_total
            items.append({"product_id": product["id"], "qty": qty, "cost": product["cost"], "total": line_total})
        purchases.append(
            {
                "supplier_id": supplier_id,
                "purchased_at": f"{year}-{month}-01 09:40:00",
                "subtotal": money(subtotal),
                "total": money(subtotal),
                "items": items,
                "notes": "Monthly replenishment",
            }
        )
    for index, purchase in enumerate(purchases, start=1):
        purchase["id"] = index
        purchase["reference"] = f"PUR-{10000 + index}"

    # Books: purchased - purchase_returns - sold + sale_returns + adjustment = ending stock.
    adjustments = []
    for product in products:
        sold = sum(sold_units[product["id"]].values())
        purchased = sum(buy_units[product["id"]].values())
        sret = return_units[product["id"]]
        pret = pret_units[product["id"]]
        adj = product["end"] - (purchased - pret - sold + sret)
        if adj == 0:
            continue
        when = "2026-01-02 08:30:00" if adj > 0 else "2026-12-06 18:05:00"
        reason = "Opening stock count" if adj > 0 else "Cycle count shrinkage"
        # stock_after is the on-hand figure after this memo. The seed writes the final stock
        # directly; stock_after records the post-count quantity for the adjustment log.
        adjustments.append(
            {
                "product_id": product["id"],
                "qty_change": adj,
                "stock_after": product["end"] if adj < 0 else adj,
                "reason": reason,
                "created_at": when,
            }
        )
        expected = purchased - pret - sold + sret + adj
        if expected != product["end"]:
            raise SystemExit(f"Stock equation failed for {product['name']}: {expected} != {product['end']}")

    for product in products:
        statements.append(
            "INSERT INTO products (id, name, sku, barcode, category_id, subcategory_id, brand_id, unit_id, description, price, cost, stock, min_stock, expiry_date, active, created_at) VALUES ("
            + ", ".join(
                [
                    str(product["id"]),
                    q(product["name"]),
                    q(product["sku"]),
                    q(product["barcode"]),
                    str(product["category_id"]),
                    str(product["subcategory_id"]),
                    str(product["brand_id"]),
                    str(product["unit_id"]),
                    q(product["description"]),
                    q(product["price"]),
                    q(product["cost"]),
                    str(product["end"]),
                    str(product["min"]),
                    q(product["expiry"]),
                    "1",
                    q("2025-11-02 09:00:00"),
                ]
            )
            + ")"
        )

    item_id = 1
    for purchase in purchases:
        statements.append(
            "INSERT INTO purchases (id, reference, supplier_id, store_id, user_id, purchased_at, subtotal, discount_amount, tax_rate, tax_amount, total, status, notes) VALUES ("
            f"{purchase['id']}, {q(purchase['reference'])}, {purchase['supplier_id']}, 1, 2, {q(purchase['purchased_at'])}, "
            f"{q(purchase['subtotal'])}, 0, 0, 0, {q(purchase['total'])}, 'received', {q(purchase['notes'])})"
        )
        for item in purchase["items"]:
            statements.append(
                "INSERT INTO purchase_items (id, purchase_id, product_id, qty, cost, total) VALUES ("
                f"{item_id}, {purchase['id']}, {item['product_id']}, {item['qty']}, {q(item['cost'])}, {q(item['total'])})"
            )
            item_id += 1

    sale_item_ids = {}
    item_id = 1
    for sale in sales:
        statements.append(
            "INSERT INTO sales (id, reference, customer_id, store_id, user_id, sold_at, subtotal, discount_type, discount_value, discount_amount, tax_rate, tax_amount, total, amount_paid, payment_method, status, notes) VALUES ("
            f"{sale['id']}, {q(sale['reference'])}, {q(sale['customer_id'])}, {sale['store_id']}, {sale['user_id']}, {q(sale['sold_at'])}, "
            f"{q(sale['subtotal'])}, {q(sale['discount_type'])}, {q(sale['discount_value'])}, {q(sale['discount_amount'])}, "
            f"8, {q(sale['tax_amount'])}, {q(sale['total'])}, {q(sale['amount_paid'])}, {q(sale['payment_method'])}, {q(sale['status'])}, '')"
        )
        for index, item in enumerate(sale["items"]):
            statements.append(
                "INSERT INTO sale_items (id, sale_id, product_id, qty, price, cost, total) VALUES ("
                f"{item_id}, {sale['id']}, {item['product_id']}, {item['qty']}, {q(item['price'])}, {q(item['cost'])}, {q(item['total'])})"
            )
            sale_item_ids[(sale["id"], index)] = item_id
            item_id += 1

    for index, ret in enumerate(returns, start=1):
        statements.append(
            "INSERT INTO sale_returns (id, reference, sale_id, user_id, returned_at, subtotal, tax_amount, total, reason, notes) VALUES ("
            f"{index}, {q('SR-' + str(10000 + index))}, {ret['sale']['id']}, 2, {q(ret['returned_at'])}, "
            f"{q(ret['taxable'])}, {q(ret['tax'])}, {q(ret['total'])}, {q(ret['reason'])}, '')"
        )
        statements.append(
            "INSERT INTO sale_return_items (id, return_id, sale_item_id, product_id, qty, price, cost, total) VALUES ("
            f"{index}, {index}, {sale_item_ids[(ret['sale']['id'], ret['sale_item_index'])]}, {ret['product_id']}, "
            f"{ret['qty']}, {q(ret['price'])}, {q(ret['cost'])}, {q(ret['taxable'])})"
        )

    # Attach purchase returns to a purchase that contains the product.
    pr_rows = []
    for ret in purchase_returns:
        match = None
        for purchase in purchases:
            if purchase["purchased_at"][:7] == ret["ym"] and any(item["product_id"] == ret["product_id"] for item in purchase["items"]):
                match = purchase
                break
        if not match:
            raise SystemExit(f"No purchase for return of product {ret['product_id']}")
        product = by_id[ret["product_id"]]
        pr_rows.append((match, ret, product))
    for index, (purchase, ret, product) in enumerate(pr_rows, start=1):
        total = money(ret["qty"] * product["cost"])
        statements.append(
            "INSERT INTO purchase_returns (id, reference, purchase_id, user_id, returned_at, total, reason, notes) VALUES ("
            f"{index}, {q('PR-' + str(10000 + index))}, {purchase['id']}, 2, {q(ret['at'])}, {q(total)}, {q(ret['reason'])}, '')"
        )
        statements.append(
            "INSERT INTO purchase_return_items (id, return_id, product_id, qty, cost, total) VALUES ("
            f"{index}, {index}, {product['id']}, {ret['qty']}, {q(product['cost'])}, {q(total)})"
        )

    expense_plan = [
        ("Rent", 2800, 1, "Freshmart storefront rent"),
        ("Payroll", 3600, 2, "Floor team and manager draw"),
        ("Utilities", 430, 3, "Power, water, and internet"),
        ("Marketing", 520, 5, "Neighborhood ads and loyalty cards"),
        ("Supplies", 210, 8, "Bags, receipt rolls, and cleaning"),
        ("Insurance", 260, 6, "Liability and inventory cover"),
    ]
    expense_id = 1
    for year in (2025, 2026):
        last_month = 12
        for month in range(1, last_month + 1):
            for category, amount, day, description in expense_plan:
                if month == 12 and year == 2026 and day > 7:
                    day = 1
                spent = f"{year:04d}-{month:02d}-{day:02d} 08:00:00"
                statements.append(
                    "INSERT INTO expenses (id, category, amount, spent_at, description, user_id, store_id) VALUES ("
                    f"{expense_id}, {q(category)}, {q(float(amount))}, {q(spent)}, {q(description)}, 1, 1)"
                )
                expense_id += 1
            statements.append(
                "INSERT INTO expenses (id, category, amount, spent_at, description, user_id, store_id) VALUES ("
                f"{expense_id}, 'Rent', 1200, {q(f'{year:04d}-{month:02d}-01 08:05:00')}, 'Harbor Outlet rent', 1, 2)"
            )
            expense_id += 1

    for index, adj in enumerate(adjustments, start=1):
        statements.append(
            "INSERT INTO stock_adjustments (id, product_id, qty_change, stock_after, reason, user_id, created_at) VALUES ("
            f"{index}, {adj['product_id']}, {adj['qty_change']}, {adj['stock_after']}, {q(adj['reason'])}, 2, {q(adj['created_at'])})"
        )

    logs = [
        (1, "login", "session", 1, "Signed in", "2026-12-07 08:02:00"),
        (3, "login", "session", 3, "Opened the register", "2026-12-07 08:10:00"),
        (2, "update", "settings", None, "Confirmed tax rate at 8%", "2026-11-02 10:00:00"),
        (2, "adjust", "stock", 1, "Cycle count on USB-C Charger Cable", "2026-12-06 18:05:00"),
    ]
    for sale in sales[-8:]:
        logs.append((sale["user_id"], "sale", "sale", sale["id"], f"Completed {sale['reference']}", sale["sold_at"]))
    for purchase in purchases[-4:]:
        logs.append((2, "purchase", "purchase", purchase["id"], f"Received {purchase['reference']}", purchase["purchased_at"]))
    for index, (user_id, action, entity, entity_id, details, created) in enumerate(logs, start=1):
        statements.append(
            "INSERT INTO activity_logs (id, user_id, action, entity, entity_id, details, created_at) VALUES ("
            f"{index}, {user_id}, {q(action)}, {q(entity)}, {q(entity_id)}, {q(details)}, {q(created)})"
        )

    sql = ";\n".join(statements) + ";\n"
    OUT.write_text(sql)
    MIGRATION.parent.mkdir(parents=True, exist_ok=True)
    MIGRATION.write_text(sql)
    schema = (ROOT / "schema.sql").read_text()
    (MIGRATION.parent / "0001_schema.sql").write_text(schema)

    monthly = defaultdict(float)
    today = 0
    for sale in sales:
        monthly[sale["sold_at"][:7]] += sale["total"]
        if sale["sold_at"].startswith("2026-12-07"):
            today += 1
    print(f"sales={len(sales)} purchases={len(purchases)} returns={len(returns)} today={today} bytes={len(sql)}")
    for key in sorted(monthly):
        if key.startswith("2026"):
            print(f"  {key} ${monthly[key]:,.0f}")


if __name__ == "__main__":
    main()
