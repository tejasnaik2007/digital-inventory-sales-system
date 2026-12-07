"""Forgot / reset password tests. Email sending is captured, no network needed.

Run: pytest tests   (needs fastapi, httpx, pytest)
"""

import hashlib
import re
import sqlite3
import sys
from datetime import datetime, timedelta
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))


@pytest.fixture()
def env(tmp_path, monkeypatch):
    db_path = tmp_path / "test.db"
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{db_path}")
    monkeypatch.setenv("SECRET_KEY", "test-secret")
    monkeypatch.delenv("BREVO_API_KEY", raising=False)
    from fastapi.testclient import TestClient
    from backend import mailer, db as dbmod
    from backend.main import app

    sent = []

    async def fake_send(env, to_email, to_name, subject, html, text):
        sent.append({"to": to_email, "subject": subject, "html": html, "text": text})
        return True

    monkeypatch.setattr(mailer, "send_email", fake_send)
    dbmod._OPTIONAL_COLUMNS.clear()
    with TestClient(app) as client:
        yield client, sent, db_path


def login(client, email="admin@demo.com", password="Admin@123"):
    return client.post("/api/auth/login", json={"email": email, "password": password})


def token_from(sent):
    match = re.search(r"reset\.html\?token=([A-Za-z0-9_\-]+)", sent[-1]["html"])
    assert match, "reset link missing from email"
    return match.group(1)


def test_generic_response_for_known_unknown_and_bad_email(env):
    client, sent, _ = env
    known = client.post("/api/auth/forgot", json={"email": "admin@demo.com"})
    unknown = client.post("/api/auth/forgot", json={"email": "nobody@example.com"})
    bad = client.post("/api/auth/forgot", json={"email": "not-an-email"})
    assert known.status_code == unknown.status_code == bad.status_code == 200
    assert known.json() == unknown.json() == bad.json()
    assert "If an account exists" in known.json()["message"]
    assert len(sent) == 1 and sent[0]["to"] == "admin@demo.com"


def test_only_hash_is_stored(env):
    client, sent, db_path = env
    client.post("/api/auth/forgot", json={"email": "admin@demo.com"})
    token = token_from(sent)
    rows = sqlite3.connect(db_path).execute("SELECT token_hash FROM password_resets").fetchall()
    assert rows == [(hashlib.sha256(token.encode()).hexdigest(),)]
    assert token not in rows[0][0]


def test_reset_success_single_use_and_session_revoked(env):
    client, sent, _ = env
    old_session = login(client).json()["token"]
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {old_session}"}).status_code == 200
    client.post("/api/auth/forgot", json={"email": "admin@demo.com"})
    token = token_from(sent)
    assert client.get(f"/api/auth/reset/check?token={token}").json()["valid"] is True
    ok = client.post("/api/auth/reset", json={"token": token, "password": "BrandNew9"})
    assert ok.status_code == 200, ok.text
    again = client.post("/api/auth/reset", json={"token": token, "password": "Another99"})
    assert again.status_code == 400 and "already been used" in again.json()["detail"]
    assert client.get(f"/api/auth/reset/check?token={token}").json() == {"valid": False, "reason": "used"}
    assert login(client, password="Admin@123").status_code == 401
    assert login(client, password="BrandNew9").status_code == 200
    # sessions issued before the reset no longer work
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {old_session}"}).status_code == 401


def test_expired_and_wrong_token(env):
    client, sent, db_path = env
    client.post("/api/auth/forgot", json={"email": "admin@demo.com"})
    token = token_from(sent)
    past = (datetime.now() - timedelta(minutes=1)).strftime("%Y-%m-%d %H:%M:%S")
    con = sqlite3.connect(db_path)
    con.execute("UPDATE password_resets SET expires_at = ?", (past,))
    con.commit()
    con.close()
    expired = client.post("/api/auth/reset", json={"token": token, "password": "BrandNew9"})
    assert expired.status_code == 400 and "expired" in expired.json()["detail"]
    wrong = client.post("/api/auth/reset", json={"token": "totally-wrong-token", "password": "BrandNew9"})
    assert wrong.status_code == 400 and "not valid" in wrong.json()["detail"]
    assert login(client).status_code == 200


def test_weak_password_rejected(env):
    client, sent, _ = env
    client.post("/api/auth/forgot", json={"email": "admin@demo.com"})
    token = token_from(sent)
    weak = client.post("/api/auth/reset", json={"token": token, "password": "short"})
    assert weak.status_code == 400
    # the link is still usable after a rejected password
    assert client.get(f"/api/auth/reset/check?token={token}").json()["valid"] is True


def test_rate_limit_per_email(env):
    client, sent, db_path = env
    for _ in range(5):
        assert client.post("/api/auth/forgot", json={"email": "admin@demo.com"}).status_code == 200
    count = sqlite3.connect(db_path).execute("SELECT COUNT(*) FROM password_resets").fetchone()[0]
    assert count == 3
    assert len(sent) == 3


def test_inactive_and_google_only_accounts_get_no_email(env):
    client, sent, db_path = env
    con = sqlite3.connect(db_path)
    con.execute("UPDATE users SET active = 0 WHERE email = 'cashier@demo.com'")
    con.execute(
        "INSERT INTO users (name, email, password_hash, role, active, created_at, auth_provider, google_sub) "
        "VALUES ('G', 'g@example.com', 'google-sign-in', 'cashier', 1, '2026-01-01 00:00:00', 'google', 'abc')"
    )
    con.commit()
    con.close()
    for email in ("cashier@demo.com", "g@example.com"):
        r = client.post("/api/auth/forgot", json={"email": email})
        assert r.status_code == 200 and "If an account exists" in r.json()["message"]
    assert sent == []


def test_reset_link_origin_allowlist(env):
    client, sent, _ = env
    client.post("/api/auth/forgot", json={"email": "admin@demo.com", "origin": "https://evil.example.com"})
    assert "https://digital-inventory-sales-system.pages.dev/reset.html?token=" in sent[-1]["html"]
    client.post("/api/auth/forgot", json={"email": "manager@demo.com", "origin": "https://tejasnaik2007.github.io"})
    assert "https://tejasnaik2007.github.io/digital-inventory-sales-system/reset.html?token=" in sent[-1]["html"]
    client.post("/api/auth/forgot", json={"email": "cashier@demo.com", "origin": "https://digital-inventory-sales-system-h7x9.onrender.com"})
    assert "https://digital-inventory-sales-system-h7x9.onrender.com/reset.html?token=" in sent[-1]["html"]


def test_missing_table_is_tolerated(env):
    client, sent, db_path = env
    con = sqlite3.connect(db_path)
    con.execute("DROP TABLE password_resets")
    con.commit()
    con.close()
    r = client.post("/api/auth/forgot", json={"email": "admin@demo.com"})
    assert r.status_code == 200 and "If an account exists" in r.json()["message"]
    r = client.post("/api/auth/reset", json={"token": "x", "password": "BrandNew9"})
    assert r.status_code == 400


def test_admin_can_set_password(env):
    client, _, _ = env
    admin = login(client).json()["token"]
    users = client.get("/api/users", headers={"Authorization": f"Bearer {admin}"}).json()["items"]
    cashier = next(u for u in users if u["email"] == "cashier@demo.com")
    r = client.put(
        f"/api/users/{cashier['id']}",
        headers={"Authorization": f"Bearer {admin}"},
        json={"name": cashier["name"], "email": cashier["email"], "role": cashier["role"], "active": True, "password": "CashierNew7"},
    )
    assert r.status_code == 200, r.text
    assert login(client, "cashier@demo.com", "CashierNew7").status_code == 200
