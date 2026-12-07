"""Transactional email through Brevo's HTTP API.

Works inside the Cloudflare Python Worker (JavaScript fetch) and on a normal
Python host such as Render (urllib). With no BREVO_API_KEY the email is not sent;
the caller gets False and a note is logged, so requests never fail because of mail.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import urllib.error
import urllib.request

log = logging.getLogger("nexora.mail")

BREVO_URL = "https://api.brevo.com/v3/smtp/email"
DEFAULT_FROM = "tejasnaik674@gmail.com"
SENDER_NAME = "Nexora POS"


def _env_value(env, name: str, default: str = "") -> str:
    if env is not None:
        value = getattr(env, name, None)
        if value:
            return str(value)
    return os.environ.get(name, default)


def mail_configured(env=None) -> bool:
    return bool(_env_value(env, "BREVO_API_KEY").strip())


def _urllib_post(payload: dict, api_key: str) -> tuple[int, str]:
    request = urllib.request.Request(
        BREVO_URL,
        data=json.dumps(payload).encode(),
        headers={"api-key": api_key, "content-type": "application/json", "accept": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=15) as response:
            return response.status, response.read().decode()[:300]
    except urllib.error.HTTPError as exc:
        return exc.code, exc.read().decode(errors="replace")[:300]


async def send_email(env, to_email: str, to_name: str, subject: str, html: str, text: str) -> bool:
    api_key = _env_value(env, "BREVO_API_KEY").strip()
    if not api_key:
        log.warning("Email not sent to %s: BREVO_API_KEY is not configured", to_email)
        return False
    sender = _env_value(env, "MAIL_FROM", DEFAULT_FROM).strip() or DEFAULT_FROM
    payload = {
        "sender": {"name": SENDER_NAME, "email": sender},
        "to": [{"email": to_email, "name": to_name or to_email}],
        "subject": subject,
        "htmlContent": html,
        "textContent": text,
    }
    try:
        try:
            import js  # type: ignore[import-not-found]  # Cloudflare Workers (Pyodide)
            from pyodide.ffi import to_js  # type: ignore[import-not-found]
        except ImportError:
            js = None
        if js is not None:
            options = to_js(
                {
                    "method": "POST",
                    "headers": {"api-key": api_key, "content-type": "application/json", "accept": "application/json"},
                    "body": json.dumps(payload),
                },
                dict_converter=js.Object.fromEntries,
            )
            response = await js.fetch(BREVO_URL, options)
            status = int(response.status)
            body = (await response.text())[:300] if status >= 300 else ""
        else:
            status, body = await asyncio.to_thread(_urllib_post, payload, api_key)
    except Exception as exc:  # network failure: never break the request
        log.error("Brevo request failed: %s", exc)
        return False
    if status >= 300:
        log.error("Brevo rejected the email (HTTP %s): %s", status, body)
        return False
    return True


def reset_email(name: str, link: str, minutes: int = 30) -> tuple[str, str, str]:
    subject = "Reset your Nexora POS password"
    safe_name = (name or "there").replace("<", "").replace(">", "")
    html = f"""<!DOCTYPE html>
<html><body style="margin:0;padding:0;background:#f4f6fb;font-family:'Segoe UI',Helvetica,Arial,sans-serif;color:#1b2559">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f6fb;padding:32px 12px">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:18px;overflow:hidden;box-shadow:0 12px 30px rgba(27,37,89,.08)">
        <tr><td style="background:linear-gradient(135deg,#141c36,#1b2559 60%,#c56a22);padding:26px 32px;color:#ffffff">
          <span style="display:inline-block;width:34px;height:34px;line-height:34px;text-align:center;border-radius:10px;background:#ff9f43;font-weight:800">N</span>
          <span style="font-size:20px;font-weight:800;margin-left:10px;vertical-align:middle">Nexora</span>
          <span style="font-size:11px;font-weight:800;background:rgba(255,255,255,.18);border-radius:6px;padding:3px 6px;margin-left:6px;vertical-align:middle">POS</span>
        </td></tr>
        <tr><td style="padding:32px">
          <h1 style="margin:0 0 12px;font-size:24px">Reset your password</h1>
          <p style="margin:0 0 18px;line-height:1.6;color:#3d4666">Hi {safe_name}, we received a request to reset the password for your Nexora POS account. Click the button below to choose a new one.</p>
          <p style="margin:26px 0;text-align:center">
            <a href="{link}" style="display:inline-block;background:#ff9f43;color:#ffffff;text-decoration:none;font-weight:800;padding:14px 28px;border-radius:12px">Choose a new password</a>
          </p>
          <p style="margin:0 0 10px;line-height:1.6;color:#66708a;font-size:13px">This link works once and expires in {minutes} minutes. If the button doesn't work, copy this address into your browser:</p>
          <p style="margin:0 0 18px;word-break:break-all;font-size:13px"><a href="{link}" style="color:#c56a12">{link}</a></p>
          <p style="margin:0;line-height:1.6;color:#66708a;font-size:13px">If you didn't ask for this, you can ignore this email. Your password won't change.</p>
        </td></tr>
        <tr><td style="padding:16px 32px;background:#f8f9fd;color:#8a92a8;font-size:12px">Nexora POS - Digital inventory and sales management system</td></tr>
      </table>
    </td></tr>
  </table>
</body></html>"""
    text = (
        f"Hi {safe_name},\n\nWe received a request to reset your Nexora POS password.\n"
        f"Open this link to choose a new one (valid {minutes} minutes, one use):\n{link}\n\n"
        "If you didn't ask for this, ignore this email.\n\nNexora POS - Digital inventory and sales management system"
    )
    return subject, html, text
