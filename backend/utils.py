"""Shared helpers that stay on the Python standard library."""

from __future__ import annotations

import re
from datetime import date, datetime, timedelta
from decimal import Decimal, ROUND_HALF_UP

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def money(value) -> float:
    return float(Decimal(str(value if value is not None else 0)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


def now_str() -> str:
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def today_str() -> str:
    return datetime.now().strftime("%Y-%m-%d")


def parse_day(value: str) -> date:
    return datetime.strptime(value[:10], "%Y-%m-%d").date()


def day_start(value: date) -> str:
    return value.strftime("%Y-%m-%d 00:00:00")


def day_end(value: date) -> str:
    return value.strftime("%Y-%m-%d 23:59:59")


def pretty_day(value: date) -> str:
    return value.strftime("%d %b %Y")


def like(term: str) -> str:
    escaped = term.lower().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


def clean_email(value: str) -> str:
    email = (value or "").strip().lower()
    if not EMAIL_RE.match(email):
        raise ValueError("Enter a valid email address")
    return email


def page_window(page: int, page_size: int) -> tuple[int, int, int]:
    page = max(1, int(page or 1))
    page_size = min(200, max(1, int(page_size or 20)))
    return page, page_size, (page - 1) * page_size


def pct_change(current: float, previous: float):
    if previous == 0:
        return 100.0 if current > 0 else 0.0
    return round((current - previous) / abs(previous) * 100, 1)


def range_bounds(key: str, today: date):
    key = (key or "1y").lower()
    if key == "1d":
        start = end = today
        label = "vs yesterday"
    elif key == "1w":
        end = today
        start = today - timedelta(days=6)
        label = "vs last week"
    elif key == "1m":
        end = today
        start = today - timedelta(days=29)
        label = "vs last month"
    elif key == "3m":
        end = today
        start = today - timedelta(days=89)
        label = "vs prior 3 months"
    elif key == "6m":
        end = today
        start = today - timedelta(days=179)
        label = "vs prior 6 months"
    elif key == "1y":
        start = date(today.year, 1, 1)
        end = today
        label = "vs prior year"
    else:
        raise ValueError("Unknown range")
    if key == "1y":
        prev_start = date(today.year - 1, 1, 1)
        try:
            prev_end = date(today.year - 1, today.month, today.day)
        except ValueError:
            prev_end = date(today.year - 1, today.month, today.day - 1)
    else:
        days = (end - start).days + 1
        prev_end = start - timedelta(days=1)
        prev_start = prev_end - timedelta(days=days - 1)
    return {
        "key": key,
        "start": start,
        "end": end,
        "prev_start": prev_start,
        "prev_end": prev_end,
        "label": f"{pretty_day(start)} - {pretty_day(end)}",
        "comparison": label,
    }


def format_inr(value, decimals: int = 2) -> str:
    """Indian digit grouping: 108659.75 -> 1,08,659.75"""
    number = float(value or 0)
    sign = "-" if number < 0 else ""
    whole, _, frac = f"{abs(number):.{decimals}f}".partition(".")
    if len(whole) > 3:
        head, tail = whole[:-3], whole[-3:]
        parts = []
        while len(head) > 2:
            parts.insert(0, head[-2:])
            head = head[:-2]
        if head:
            parts.insert(0, head)
        whole = ",".join(parts) + "," + tail
    return sign + whole + ("." + frac if decimals else "")
