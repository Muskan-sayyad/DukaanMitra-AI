"""Database engine and session management for DukaanMitra AI (Supabase PostgreSQL).

Security & reliability:
- Reads DATABASE_URL exclusively from server environment variables (never sent to frontend).
- Normalizes postgres:// / postgresql:// to postgresql+psycopg://.
- Configures SSL (sslmode=require) and disables prepared statements for Supabase
  Transaction Pooler (port 6543 / pooler.supabase.com) automatically.
- Uses create_all (CREATE TABLE IF NOT EXISTS) — NEVER drops, truncates, or wipes data.
"""

from __future__ import annotations

import logging
import os
import re
from collections.abc import Generator
from pathlib import Path
from typing import Any
from urllib.parse import parse_qsl, unquote, urlencode, urlsplit, urlunsplit

from dotenv import load_dotenv
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

logger = logging.getLogger("dukaanmitra.db")

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env", override=False)

# Non-libpq ORM query parameters (e.g. from Prisma/Supabase ORM snippets) that cause
# psycopg v3 to fail with ProgrammingError: invalid URI query parameter.
_NON_LIBPQ_PARAMS = {"pgbouncer", "connection_limit", "pool_timeout", "schema"}

_URL_CREDS_RE = re.compile(r"([a-zA-Z][a-zA-Z0-9+.-]*://)([^:@/\s]+):([^@/\s]+)@")
_KV_PASSWORD_RE = re.compile(r"(password\s*=\s*)([^\s&;'\"]+)", re.IGNORECASE)


class Base(DeclarativeBase):
    """Shared SQLAlchemy declarative base for all DukaanMitra AI tables."""


_engine: Engine | None = None
_engine_url: str | None = None
_SessionLocal: sessionmaker[Session] | None = None


def _strip_outer_quotes(raw: str) -> str:
    cleaned = raw.strip()
    if len(cleaned) >= 2 and cleaned[0] == cleaned[-1] and cleaned[0] in ('"', "'"):
        return cleaned[1:-1].strip()
    return cleaned


def get_database_url() -> str:
    """Return DATABASE_URL freshly from env (empty string when unset or placeholder)."""
    load_dotenv(BASE_DIR / ".env", override=False)
    raw = _strip_outer_quotes(os.getenv("DATABASE_URL", ""))
    if not raw or "your_password" in raw or "your_project" in raw:
        return ""
    return raw


def normalize_database_url(raw_url: str) -> str:
    """Normalize PostgreSQL URLs to use psycopg v3 and enforce SSL on Supabase hosts."""
    url = _strip_outer_quotes(raw_url)
    if url.startswith("sqlite:"):
        return url

    if url.startswith("postgres://"):
        url = "postgresql+psycopg://" + url[len("postgres://") :]
    elif url.startswith("postgresql://") and not url.startswith("postgresql+"):
        url = "postgresql+psycopg://" + url[len("postgresql://") :]

    parts = urlsplit(url)
    host = (parts.hostname or "").lower()
    raw_query = dict(parse_qsl(parts.query, keep_blank_values=True))
    query = {k: v for k, v in raw_query.items() if k.lower() not in _NON_LIBPQ_PARAMS}

    if "supabase.co" in host or "supabase.com" in host:
        query.setdefault("sslmode", "require")

    return urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(query), parts.fragment))


def get_safe_connection_summary(raw_url: str) -> dict[str, Any]:
    """Return non-secret connection diagnostics (NEVER includes password or full DATABASE_URL)."""
    cleaned = _strip_outer_quotes(raw_url)
    if not cleaned:
        return {"configured": False}
    if cleaned.startswith("sqlite:"):
        return {"scheme": "sqlite", "host": "local-file", "warnings": []}

    normalized = normalize_database_url(cleaned)
    raw_parts = urlsplit(cleaned)
    norm_parts = urlsplit(normalized)
    host = (norm_parts.hostname or "").lower()
    try:
        port = norm_parts.port or 5432
    except ValueError:
        port = None
    raw_query = dict(parse_qsl(raw_parts.query, keep_blank_values=True))
    norm_query = dict(parse_qsl(norm_parts.query, keep_blank_values=True))
    stripped_params = sorted(k for k in raw_query if k.lower() in _NON_LIBPQ_PARAMS)
    is_pooler = "pooler.supabase.com" in host
    is_direct_supabase = host.startswith("db.") and host.endswith(".supabase.co")

    username = norm_parts.username or ""
    if not username:
        username_format = "missing"
    elif "." in username:
        username_format = "pooler_qualified"
    else:
        username_format = "plain"

    warnings: list[str] = []
    if "@" in (raw_parts.netloc.rsplit("@", 1)[0] if "@" in raw_parts.netloc else ""):
        warnings.append("Password appears to contain an unencoded '@' character; URL-encode special characters (e.g. %40).")
    if is_direct_supabase:
        warnings.append("Direct Supabase host (db.*.supabase.co) is IPv6-only on Free tier; Render requires Session Pooler (aws-X-<region>.pooler.supabase.com:5432).")
    if is_pooler and username_format == "plain":
        warnings.append("Supabase Pooler requires username format 'postgres.<project-ref>', not plain 'postgres'.")
    if stripped_params:
        warnings.append(f"Removed unsupported psycopg URI parameter(s): {', '.join(stripped_params)}.")
    if port is None:
        warnings.append("Port could not be parsed cleanly; check for unencoded special characters in the password.")

    return {
        "scheme": norm_parts.scheme,
        "host": host or None,
        "port": port,
        "database": norm_parts.path.lstrip("/") or "postgres",
        "usernameFormat": username_format,
        "sslmode": norm_query.get("sslmode"),
        "isPooler": is_pooler,
        "isDirectSupabaseHost": is_direct_supabase,
        "prepareThresholdDisabled": is_pooler or port == 6543,
        "strippedParams": stripped_params,
        "warnings": warnings,
    }


def sanitize_db_error(exc: Exception, raw_url: str = "") -> str:
    """Return a concise error message with DATABASE_URL, passwords, and credentials redacted."""
    msg = str(exc) or exc.__class__.__name__
    candidate_url = _strip_outer_quotes(raw_url or os.getenv("DATABASE_URL", ""))
    if candidate_url:
        msg = msg.replace(candidate_url, "[REDACTED_DATABASE_URL]")
        try:
            normalized = normalize_database_url(candidate_url)
            msg = msg.replace(normalized, "[REDACTED_DATABASE_URL]")
            parts = urlsplit(candidate_url)
            secrets: set[str] = set()
            if parts.password:
                secrets.add(parts.password)
                secrets.add(unquote(parts.password))
            # Also extract full password when it contains unencoded '@' characters.
            if "@" in parts.netloc:
                creds = parts.netloc.rsplit("@", 1)[0]
                if ":" in creds:
                    raw_pw = creds.split(":", 1)[1]
                    if raw_pw:
                        secrets.add(raw_pw)
                        secrets.add(unquote(raw_pw))
                        for segment in raw_pw.split("@"):
                            if len(segment) >= 3:
                                secrets.add(segment)
            for secret in sorted(secrets, key=len, reverse=True):
                if secret:
                    msg = msg.replace(secret, "***")
        except Exception:
            pass
    msg = _URL_CREDS_RE.sub(r"\1***:***@", msg)
    msg = _KV_PASSWORD_RE.sub(r"\1***", msg)
    # Collapse newlines and bound length for clean logs & API responses.
    msg = " ".join(msg.split())
    return msg[:300]


def _build_engine_kwargs(normalized_url: str) -> dict[str, Any]:
    if normalized_url.startswith("sqlite:"):
        return {
            "future": True,
            "connect_args": {"check_same_thread": False},
        }

    parts = urlsplit(normalized_url)
    host = (parts.hostname or "").lower()
    port = parts.port
    connect_args: dict[str, Any] = {"connect_timeout": 10}

    # Supabase Transaction Pooler (PgBouncer on port 6543) requires disabling prepared statements.
    if "pooler.supabase.com" in host or port == 6543:
        connect_args["prepare_threshold"] = None

    return {
        "future": True,
        "pool_pre_ping": True,
        "pool_size": 3,
        "max_overflow": 2,
        "pool_recycle": 300,
        "connect_args": connect_args,
    }


def get_engine(override_url: str | None = None) -> Engine | None:
    """Return a cached SQLAlchemy Engine, or None if DATABASE_URL is not configured."""
    global _engine, _engine_url, _SessionLocal
    raw = override_url if override_url is not None else get_database_url()
    if not raw:
        return None

    normalized = normalize_database_url(raw)
    if _engine is not None and _engine_url == normalized:
        return _engine

    # Ensure ORM models are imported before metadata operations.
    _safe_import_models()
    _engine = create_engine(normalized, **_build_engine_kwargs(normalized))
    _engine_url = normalized
    _SessionLocal = sessionmaker(bind=_engine, autoflush=False, autocommit=False, future=True)
    return _engine


def _safe_import_models() -> None:
    try:
        import models  # noqa: F401
    except ImportError:
        from server import models  # type: ignore[no-redef]  # noqa: F401


def configure_engine_for_url(raw_url: str) -> Engine:
    """Initialize (or reconfigure) the module engine explicitly — used by tests & startup."""
    global _engine, _engine_url, _SessionLocal
    _safe_import_models()
    normalized = normalize_database_url(raw_url)
    if _engine is not None and _engine_url != normalized:
        _engine.dispose()
    _engine = create_engine(normalized, **_build_engine_kwargs(normalized))
    _engine_url = normalized
    _SessionLocal = sessionmaker(bind=_engine, autoflush=False, autocommit=False, future=True)
    return _engine


def reset_engine_cache() -> None:
    """Dispose cached engine (helpful in unit tests)."""
    global _engine, _engine_url, _SessionLocal
    if _engine is not None:
        _engine.dispose()
    _engine = None
    _engine_url = None
    _SessionLocal = None


def init_db(engine: Engine | None = None) -> bool:
    """Create missing tables idempotently without deleting or altering existing data."""
    _safe_import_models()
    raw = get_database_url()
    target = engine
    if target is None:
        if not raw:
            return False
        target = configure_engine_for_url(raw)
    try:
        Base.metadata.create_all(bind=target)
    except Exception as exc:
        logger.error(
            "Database init_db failed [%s]: %s | target=%s",
            type(exc).__name__,
            sanitize_db_error(exc, raw),
            get_safe_connection_summary(raw),
        )
        raise
    return True


def get_session_factory() -> sessionmaker[Session] | None:
    raw = get_database_url()
    if _SessionLocal is not None and _engine is not None:
        return _SessionLocal
    if not raw:
        return None
    configure_engine_for_url(raw)
    return _SessionLocal


def get_db() -> Generator[Session, None, None]:
    """FastAPI dependency yielding a database session with safe rollback/close."""
    factory = get_session_factory()
    if factory is None:
        raise RuntimeError("DB_NOT_CONFIGURED")
    session = factory()
    try:
        yield session
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


def check_db_status() -> dict[str, Any]:
    """Check database configuration and live connectivity without ever exposing DATABASE_URL."""
    raw = get_database_url()
    configured = bool(raw) or (_engine is not None)
    if not configured:
        return {
            "provider": "supabase-postgres",
            "configured": False,
            "connected": False,
            "message": "DATABASE_URL is not configured on the backend server.",
        }
    try:
        engine = _engine if _engine is not None else configure_engine_for_url(raw)
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
        return {
            "provider": "supabase-postgres",
            "configured": True,
            "connected": True,
            "message": "Connected to database.",
        }
    except Exception as exc:
        error_type = type(exc).__name__
        error_detail = sanitize_db_error(exc, raw)
        summary = get_safe_connection_summary(raw) if raw else {}
        logger.error(
            "Database connectivity check failed [%s]: %s | target=%s",
            error_type,
            error_detail,
            summary,
        )
        result: dict[str, Any] = {
            "provider": "supabase-postgres",
            "configured": True,
            "connected": False,
            "message": "Database is configured but currently unreachable.",
            "errorType": error_type,
            "errorDetail": error_detail,
        }
        if summary and summary.get("scheme") != "sqlite":
            result["connection"] = summary
        return result
