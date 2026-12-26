"""Database engine and session management for DukaanMitra AI (Supabase PostgreSQL).

Security & reliability:
- Reads DATABASE_URL exclusively from server environment variables (never sent to frontend).
- Normalizes postgres:// / postgresql:// to postgresql+psycopg://.
- Configures SSL (sslmode=require) and disables prepared statements for Supabase
  Transaction Pooler (port 6543 / pooler.supabase.com) automatically.
- Uses create_all (CREATE TABLE IF NOT EXISTS) — NEVER drops, truncates, or wipes data.
"""

from __future__ import annotations

import os
from collections.abc import Generator
from pathlib import Path
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from dotenv import load_dotenv
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env", override=False)


class Base(DeclarativeBase):
    """Shared SQLAlchemy declarative base for all DukaanMitra AI tables."""


_engine: Engine | None = None
_engine_url: str | None = None
_SessionLocal: sessionmaker[Session] | None = None


def get_database_url() -> str:
    """Return DATABASE_URL freshly from env (empty string when unset or placeholder)."""
    load_dotenv(BASE_DIR / ".env", override=False)
    raw = os.getenv("DATABASE_URL", "").strip()
    if not raw or "your_password" in raw or "your_project" in raw:
        return ""
    return raw


def normalize_database_url(raw_url: str) -> str:
    """Normalize PostgreSQL URLs to use psycopg v3 and enforce SSL on Supabase hosts."""
    url = raw_url.strip()
    if url.startswith("sqlite:"):
        return url

    if url.startswith("postgres://"):
        url = "postgresql+psycopg://" + url[len("postgres://") :]
    elif url.startswith("postgresql://") and not url.startswith("postgresql+"):
        url = "postgresql+psycopg://" + url[len("postgresql://") :]

    parts = urlsplit(url)
    host = (parts.hostname or "").lower()
    query = dict(parse_qsl(parts.query, keep_blank_values=True))

    if "supabase.co" in host or "supabase.com" in host:
        query.setdefault("sslmode", "require")

    return urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(query), parts.fragment))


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
    target = engine
    if target is None:
        raw = get_database_url()
        if not raw:
            return False
        target = configure_engine_for_url(raw)
    Base.metadata.create_all(bind=target)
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
    configured = bool(get_database_url()) or (_engine is not None)
    if not configured:
        return {
            "provider": "supabase-postgres",
            "configured": False,
            "connected": False,
            "message": "DATABASE_URL is not configured on the backend server.",
        }
    try:
        engine = _engine if _engine is not None else configure_engine_for_url(get_database_url())
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
        return {
            "provider": "supabase-postgres",
            "configured": True,
            "connected": True,
            "message": "Connected to database.",
        }
    except Exception:
        return {
            "provider": "supabase-postgres",
            "configured": True,
            "connected": False,
            "message": "Database is configured but currently unreachable.",
        }
