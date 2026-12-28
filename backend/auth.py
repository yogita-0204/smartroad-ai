"""Lightweight PBKDF2 password hashing and HMAC-signed HttpOnly session tokens (no extra deps)."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import time
from pathlib import Path

SESSION_COOKIE_NAME: str = "smartroad_session"
SESSION_TTL_SECONDS: int = 7 * 24 * 3600
_PBKDF2_ITERATIONS: int = 120_000


def get_or_create_auth_secret(storage_root: Path) -> bytes:
    """Resolve HMAC signing secret from env (required in production) or storage_root/.auth_secret."""
    env_secret = os.environ.get("SMARTROAD_AUTH_SECRET", "").strip()
    if env_secret:
        if len(env_secret) < 16:
            raise ValueError("SMARTROAD_AUTH_SECRET must be at least 16 characters.")
        return env_secret.encode("utf-8")
    if os.environ.get("SMARTROAD_ENV", "").strip().lower() == "production":
        raise RuntimeError(
            "SMARTROAD_AUTH_SECRET must be set (>= 16 chars) when SMARTROAD_ENV=production."
        )
    secret_file = Path(storage_root) / ".auth_secret"
    secret_file.parent.mkdir(parents=True, exist_ok=True)
    if secret_file.exists():
        raw = secret_file.read_text(encoding="utf-8").strip()
        if raw:
            return raw.encode("utf-8")
    generated = secrets.token_urlsafe(48)
    secret_file.write_text(generated, encoding="utf-8")
    try:
        os.chmod(secret_file, 0o600)
    except OSError:
        pass
    return generated.encode("utf-8")


def hash_password(password: str) -> str:
    """Create salted PBKDF2-SHA256 hash string."""
    if not password or len(password) < 4:
        raise ValueError("Password must be at least 4 characters.")
    salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        salt.encode("utf-8"),
        _PBKDF2_ITERATIONS,
    )
    return f"pbkdf2_sha256${_PBKDF2_ITERATIONS}${salt}${dk.hex()}"


def verify_password(password: str, encoded: str) -> bool:
    """Constant-time verification against salted PBKDF2-SHA256 hash."""
    try:
        algo, iter_s, salt, hex_hash = encoded.split("$", 3)
        if algo != "pbkdf2_sha256":
            return False
        dk = hashlib.pbkdf2_hmac(
            "sha256",
            password.encode("utf-8"),
            salt.encode("utf-8"),
            int(iter_s),
        )
        return hmac.compare_digest(dk.hex(), hex_hash)
    except Exception:
        return False


def _b64u_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64u_decode(data: str) -> bytes:
    pad = "=" * ((4 - len(data) % 4) % 4)
    return base64.urlsafe_b64decode(data + pad)


def create_session_token(
    user_id: int,
    role: str,
    full_name: str,
    secret: bytes,
    ttl_seconds: int = SESSION_TTL_SECONDS,
) -> str:
    payload = {
        "uid": int(user_id),
        "role": str(role),
        "name": str(full_name),
        "exp": int(time.time()) + int(ttl_seconds),
    }
    raw_b64 = _b64u_encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    sig = hmac.new(secret, raw_b64.encode("ascii"), hashlib.sha256).digest()
    return f"{raw_b64}.{_b64u_encode(sig)}"


def verify_session_token(token: str | None, secret: bytes) -> dict | None:
    if not token or "." not in token:
        return None
    try:
        raw_b64, sig_b64 = token.split(".", 1)
        expected_sig = hmac.new(secret, raw_b64.encode("ascii"), hashlib.sha256).digest()
        provided_sig = _b64u_decode(sig_b64)
        if not hmac.compare_digest(expected_sig, provided_sig):
            return None
        payload = json.loads(_b64u_decode(raw_b64).decode("utf-8"))
        if int(payload.get("exp", 0)) < int(time.time()):
            return None
        return payload
    except Exception:
        return None
