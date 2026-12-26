"""Supabase Auth JWT verification and race-safe shop provisioning for DukaanMitra AI.

Security guarantees:
- Verifies Supabase Auth access tokens locally using public JWKS (ES256/RS256/EdDSA)
  or optional legacy SUPABASE_JWT_SECRET (HS256). NEVER requires SUPABASE_SERVICE_ROLE_KEY.
- Strictly enforces token expiration, issuer (when SUPABASE_URL is set), and 'authenticated' audience.
- Derives shop_id exclusively from the verified JWT 'sub' claim via the shops table.
  Never trusts shop_id supplied by the frontend.
- Handles simultaneous first-login requests safely via UNIQUE(owner_user_id) + rollback retry.
"""

from __future__ import annotations

import logging
import os
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import jwt
from dotenv import load_dotenv
from fastapi import Depends, Header, HTTPException
from jwt import InvalidTokenError, PyJWKClient
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.orm import Session

try:
    import db as db_mod
    from models import ShopRow, ShopSettingsRow
except ImportError:
    from server import db as db_mod  # type: ignore[no-redef]
    from server.models import ShopRow, ShopSettingsRow  # type: ignore[no-redef]

logger = logging.getLogger("dukaanmitra.auth")

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env", override=False)

_jwks_client_cache: dict[str, PyJWKClient] = {}
_ASYMMETRIC_ALGS = {"ES256", "RS256", "RS384", "RS512", "ES384", "ES512", "EdDSA"}


@dataclass(frozen=True)
class AuthUser:
    user_id: str
    email: str
    shop_id: str
    shop_name: str


def _strip_quotes(raw: str) -> str:
    cleaned = raw.strip()
    if len(cleaned) >= 2 and cleaned[0] == cleaned[-1] and cleaned[0] in ('"', "'"):
        return cleaned[1:-1].strip()
    return cleaned


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def get_supabase_url() -> str:
    load_dotenv(BASE_DIR / ".env", override=False)
    url = _strip_quotes(os.getenv("SUPABASE_URL", "")).rstrip("/")
    if not url or "your_project" in url:
        return ""
    return url


def get_supabase_jwt_secret() -> str:
    load_dotenv(BASE_DIR / ".env", override=False)
    secret = _strip_quotes(os.getenv("SUPABASE_JWT_SECRET", ""))
    if not secret or "your_jwt_secret" in secret:
        return ""
    return secret


def _get_jwks_client(supabase_url: str) -> PyJWKClient:
    jwks_url = f"{supabase_url}/auth/v1/.well-known/jwks.json"
    client = _jwks_client_cache.get(jwks_url)
    if client is None:
        client = PyJWKClient(jwks_url, cache_keys=True, lifespan=600)
        _jwks_client_cache[jwks_url] = client
    return client


def clear_jwks_cache() -> None:
    _jwks_client_cache.clear()


def verify_supabase_jwt(token: str) -> dict[str, Any]:
    """Verify a Supabase Auth Bearer JWT and return validated claims."""
    if not token or len(token) < 20:
        raise HTTPException(
            status_code=401,
            detail={"code": "AUTH_REQUIRED", "message": "Authentication token is required."},
        )

    supabase_url = get_supabase_url()
    jwt_secret = get_supabase_jwt_secret()
    if not supabase_url and not jwt_secret:
        raise HTTPException(
            status_code=503,
            detail={
                "code": "AUTH_NOT_CONFIGURED",
                "message": "Authentication is not configured on the backend server (set SUPABASE_URL).",
            },
        )

    try:
        header = jwt.get_unverified_header(token)
    except InvalidTokenError as exc:
        raise HTTPException(
            status_code=401,
            detail={"code": "INVALID_TOKEN", "message": "Invalid authentication token format."},
        ) from exc

    alg = str(header.get("alg") or "")
    if alg == "none" or not alg:
        raise HTTPException(
            status_code=401,
            detail={"code": "INVALID_TOKEN", "message": "Unsupported token algorithm."},
        )

    issuer = f"{supabase_url}/auth/v1" if supabase_url else None
    decode_options = {
        "require": ["sub", "exp"],
        "verify_exp": True,
        "verify_aud": True,
        "verify_iss": bool(issuer),
    }

    try:
        if alg in _ASYMMETRIC_ALGS:
            if not supabase_url:
                raise HTTPException(
                    status_code=503,
                    detail={
                        "code": "AUTH_NOT_CONFIGURED",
                        "message": "SUPABASE_URL is required to verify asymmetric Supabase tokens.",
                    },
                )
            signing_key = _get_jwks_client(supabase_url).get_signing_key_from_jwt(token)
            claims = jwt.decode(
                token,
                signing_key.key,
                algorithms=[alg],
                audience="authenticated",
                issuer=issuer,
                options=decode_options,
            )
        elif alg == "HS256":
            if not jwt_secret:
                raise HTTPException(
                    status_code=401,
                    detail={
                        "code": "INVALID_TOKEN",
                        "message": "HS256 token rejected because SUPABASE_JWT_SECRET is not configured.",
                    },
                )
            claims = jwt.decode(
                token,
                jwt_secret,
                algorithms=["HS256"],
                audience="authenticated",
                issuer=issuer,
                options=decode_options,
            )
        else:
            raise HTTPException(
                status_code=401,
                detail={"code": "INVALID_TOKEN", "message": f"Unsupported token algorithm: {alg}"},
            )
    except HTTPException:
        raise
    except jwt.ExpiredSignatureError as exc:
        raise HTTPException(
            status_code=401,
            detail={"code": "TOKEN_EXPIRED", "message": "Session expired. Please sign in again."},
        ) from exc
    except InvalidTokenError as exc:
        logger.warning("JWT verification failed [%s]", type(exc).__name__)
        raise HTTPException(
            status_code=401,
            detail={"code": "INVALID_TOKEN", "message": "Invalid authentication token."},
        ) from exc

    sub = str(claims.get("sub") or "").strip()
    if not sub:
        raise HTTPException(
            status_code=401,
            detail={"code": "INVALID_TOKEN", "message": "Token is missing user identity (sub)."},
        )
    return claims


def extract_bearer_token(authorization: str | None) -> str:
    if not authorization:
        raise HTTPException(
            status_code=401,
            detail={"code": "AUTH_REQUIRED", "message": "Please sign in to access this resource."},
        )
    parts = authorization.strip().split(" ", 1)
    if len(parts) != 2 or parts[0].lower() != "bearer" or not parts[1].strip():
        raise HTTPException(
            status_code=401,
            detail={"code": "AUTH_REQUIRED", "message": "Authorization header must use Bearer token."},
        )
    return parts[1].strip()


def require_auth_claims(authorization: str | None = Header(default=None)) -> dict[str, Any]:
    """FastAPI dependency that verifies the Bearer JWT (suitable for AI/TTS endpoints too)."""
    token = extract_bearer_token(authorization)
    return verify_supabase_jwt(token)


def get_or_provision_shop(
    session: Session,
    *,
    user_id: str,
    email: str = "",
    shop_name_hint: str = "",
) -> ShopRow:
    """Safely look up or create a shop for user_id, handling concurrent first logins atomically."""
    existing = session.execute(
        select(ShopRow).where(ShopRow.owner_user_id == user_id)
    ).scalar_one_or_none()
    if existing is not None:
        return existing

    clean_name = shop_name_hint.strip()[:200] or "My Kirana Shop"
    owner_label = email.split("@")[0][:160] if email else "Shopkeeper"
    shop_id = str(uuid.uuid4())
    now = _now_iso()

    new_shop = ShopRow(
        id=shop_id,
        owner_user_id=user_id,
        shop_name=clean_name,
        created_at=now,
        updated_at=now,
    )
    new_settings = ShopSettingsRow(
        id=f"{shop_id}:default",
        shop_id=shop_id,
        shop_name=clean_name,
        owner_name=owner_label,
        phone="",
        address="",
        upi_id="",
        default_language="en",
        voice_language="en-IN",
        voice_feedback_enabled=True,
        next_bill_number=1001,
        updated_at=now,
    )
    try:
        session.add(new_shop)
        session.flush()
        session.add(new_settings)
        session.commit()
        session.refresh(new_shop)
        return new_shop
    except IntegrityError:
        # Another concurrent first-login request created this owner's shop first.
        session.rollback()
        existing = session.execute(
            select(ShopRow).where(ShopRow.owner_user_id == user_id)
        ).scalar_one_or_none()
        if existing is not None:
            return existing
        raise


def get_current_shop(
    claims: dict[str, Any] = Depends(require_auth_claims),
) -> AuthUser:
    """FastAPI dependency returning the authenticated user and their server-verified shop_id."""
    user_id = str(claims["sub"]).strip()
    email = str(claims.get("email") or "").strip()
    user_meta = claims.get("user_metadata")
    shop_name_hint = ""
    if isinstance(user_meta, dict):
        shop_name_hint = str(user_meta.get("shop_name") or user_meta.get("shopName") or "").strip()

    factory = db_mod.get_session_factory()
    if factory is None:
        raise HTTPException(
            status_code=503,
            detail={
                "code": "DB_NOT_CONFIGURED",
                "message": "DATABASE_URL is not configured on the backend server.",
            },
        )

    session = factory()
    try:
        shop = get_or_provision_shop(
            session,
            user_id=user_id,
            email=email,
            shop_name_hint=shop_name_hint,
        )
        return AuthUser(
            user_id=user_id,
            email=email,
            shop_id=shop.id,
            shop_name=shop.shop_name,
        )
    except OperationalError as exc:
        session.rollback()
        raise HTTPException(
            status_code=503,
            detail={
                "code": "DB_UNAVAILABLE",
                "message": "Database is temporarily unavailable. Local data remains safe.",
            },
        ) from exc
    finally:
        session.close()
