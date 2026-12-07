import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{tmp_path / 'test.db'}")
    monkeypatch.setenv("SECRET_KEY", "test-secret")
    from fastapi.testclient import TestClient
    from backend.main import app

    with TestClient(app) as c:
        yield c


def test_demo_login_opens_admin_session(client):
    r = client.post("/api/auth/demo")
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["user"]["email"] == "admin@demo.com" and body["user"]["role"] == "admin"
    assert "password" not in r.text.lower()
    me = client.get("/api/bootstrap", headers={"Authorization": f"Bearer {body['token']}"})
    assert me.status_code == 200 and me.json()["user"]["role"] == "admin"


def test_reset_link_allows_vercel_origin(client):
    from backend.password_reset import _normalize_origin
    assert _normalize_origin("https://digital-inventory-sales-system.vercel.app") == "https://digital-inventory-sales-system.vercel.app"
    assert _normalize_origin("https://evil.vercel.app") is None
