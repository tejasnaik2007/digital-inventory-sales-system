"""Google sign-in endpoint tests. Google's tokeninfo call is mocked, no network needed.

Run: pytest tests   (needs fastapi, httpx, pytest)
"""

import os
import sys
import time
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

CLIENT_ID = "test-client-id.apps.googleusercontent.com"


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{tmp_path / 'test.db'}")
    monkeypatch.setenv("GOOGLE_CLIENT_ID", CLIENT_ID)
    monkeypatch.setenv("SECRET_KEY", "test-secret")
    from fastapi.testclient import TestClient
    from backend.main import app

    with TestClient(app) as test_client:
        yield test_client


def claims(**overrides):
    base = {
        "aud": CLIENT_ID,
        "iss": "https://accounts.google.com",
        "exp": str(int(time.time()) + 600),
        "email": "new.person@gmail.com",
        "email_verified": "true",
        "sub": "1111",
        "name": "New Person",
    }
    base.update(overrides)
    return base


def mock_google(monkeypatch, data):
    async def fake(_credential):
        return data

    monkeypatch.setattr("backend.google_auth.fetch_tokeninfo", fake)


def post(client, credential="tok"):
    return client.post("/api/auth/google", json={"credential": credential})


def test_password_login_still_works(client):
    response = client.post("/api/auth/login", json={"email": "admin@demo.com", "password": "Admin@123"})
    assert response.status_code == 200
    assert response.json()["user"]["role"] == "admin"


def test_new_google_user_is_cashier_and_token_works(client, monkeypatch):
    mock_google(monkeypatch, claims())
    response = post(client)
    assert response.status_code == 200
    body = response.json()
    assert body["user"]["email"] == "new.person@gmail.com"
    assert body["user"]["role"] == "cashier"
    me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {body['token']}"})
    assert me.status_code == 200
    assert client.get("/api/dashboard", headers={"Authorization": f"Bearer {body['token']}"}).status_code == 200


def test_owner_email_becomes_admin(client, monkeypatch):
    mock_google(monkeypatch, claims(email="tejasnaik674@gmail.com", sub="2222", name="Teju"))
    response = post(client)
    assert response.status_code == 200
    assert response.json()["user"]["role"] == "admin"


def test_second_google_login_reuses_account(client, monkeypatch):
    mock_google(monkeypatch, claims())
    first = post(client).json()["user"]["id"]
    second = post(client).json()["user"]["id"]
    assert first == second


def test_existing_password_user_is_linked_not_duplicated(client, monkeypatch):
    mock_google(monkeypatch, claims(email="manager@demo.com", sub="3333"))
    response = post(client)
    assert response.status_code == 200
    assert response.json()["user"]["role"] == "manager"
    assert client.post("/api/auth/login", json={"email": "manager@demo.com", "password": "Manager@123"}).status_code == 200


def test_google_account_cannot_be_hijacked_by_other_sub(client, monkeypatch):
    mock_google(monkeypatch, claims(sub="4444"))
    assert post(client).status_code == 200
    mock_google(monkeypatch, claims(sub="5555"))
    assert post(client).status_code == 403


@pytest.mark.parametrize(
    "override",
    [
        {"aud": "someone-else.apps.googleusercontent.com"},
        {"iss": "https://evil.example"},
        {"exp": str(int(time.time()) - 5)},
        {"email_verified": "false"},
        {"email": ""},
    ],
)
def test_bad_tokens_are_rejected(client, monkeypatch, override):
    mock_google(monkeypatch, claims(**override))
    assert post(client).status_code == 401


def test_google_users_cannot_use_password_login(client, monkeypatch):
    mock_google(monkeypatch, claims())
    post(client)
    for password in ("google-sign-in", "", "anything123"):
        response = client.post("/api/auth/login", json={"email": "new.person@gmail.com", "password": password or "x"})
        assert response.status_code == 401


def test_rejected_by_google_returns_401(client, monkeypatch):
    from backend.google_auth import GoogleAuthError

    async def fake(_credential):
        raise GoogleAuthError("Google sign-in could not be verified")

    monkeypatch.setattr("backend.google_auth.fetch_tokeninfo", fake)
    assert post(client).status_code == 401


def test_not_configured_returns_503_and_config_empty(client, monkeypatch):
    monkeypatch.delenv("GOOGLE_CLIENT_ID")
    assert post(client).status_code == 503
    assert client.get("/api/auth/config").json() == {"google_client_id": ""}


def test_config_reports_client_id(client):
    assert client.get("/api/auth/config").json() == {"google_client_id": CLIENT_ID}
