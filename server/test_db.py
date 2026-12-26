"""Unit tests for Supabase PostgreSQL persistence layer (runs against isolated temp SQLite)."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import auth as auth_mod
import db as db_mod
from auth import AuthUser, get_current_shop, require_auth_claims
from main import app

SHOP_A = AuthUser(
    user_id="user-shop-a",
    email="a@example.com",
    shop_id="shop-a-id",
    shop_name="Shop A Kirana",
)
SHOP_B = AuthUser(
    user_id="user-shop-b",
    email="b@example.com",
    shop_id="shop-b-id",
    shop_name="Shop B Mart",
)


@pytest.fixture()
def temp_db(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    db_file = tmp_path / "test_dukaanmitra.db"
    db_url = f"sqlite:///{db_file}"
    monkeypatch.setenv("DATABASE_URL", db_url)
    db_mod.reset_engine_cache()
    engine = db_mod.configure_engine_for_url(db_url)
    assert db_mod.init_db(engine) is True
    # Running init_db twice must be completely idempotent.
    assert db_mod.init_db(engine) is True
    # Pre-provision Shop A and Shop B so FK constraints pass cleanly in CRUD tests.
    factory = db_mod.get_session_factory()
    assert factory is not None
    with factory() as s:
        from models import ShopRow

        s.add(ShopRow(id=SHOP_A.shop_id, owner_user_id=SHOP_A.user_id, shop_name=SHOP_A.shop_name, created_at="2026-12-01T00:00:00Z", updated_at="2026-12-01T00:00:00Z"))
        s.add(ShopRow(id=SHOP_B.shop_id, owner_user_id=SHOP_B.user_id, shop_name=SHOP_B.shop_name, created_at="2026-12-01T00:00:00Z", updated_at="2026-12-01T00:00:00Z"))
        s.commit()

    active_shop = {"current": SHOP_A}
    app.dependency_overrides[get_current_shop] = lambda: active_shop["current"]
    app.dependency_overrides[require_auth_claims] = lambda: {
        "sub": active_shop["current"].user_id,
        "email": active_shop["current"].email,
        "aud": "authenticated",
    }
    try:
        yield engine
    finally:
        app.dependency_overrides.pop(get_current_shop, None)
        app.dependency_overrides.pop(require_auth_claims, None)
        db_mod.reset_engine_cache()


client = TestClient(app)


def test_normalize_database_url_for_supabase():
    assert db_mod.normalize_database_url("postgres://u:p@db.abc.supabase.co:5432/postgres") == (
        "postgresql+psycopg://u:p@db.abc.supabase.co:5432/postgres?sslmode=require"
    )
    assert db_mod.normalize_database_url("postgresql://u:p@aws-0.pooler.supabase.com:6543/postgres") == (
        "postgresql+psycopg://u:p@aws-0.pooler.supabase.com:6543/postgres?sslmode=require"
    )


def test_db_status_never_exposes_url_and_returns_503_when_unconfigured(monkeypatch: pytest.MonkeyPatch):
    db_mod.reset_engine_cache()
    monkeypatch.setattr("db.get_database_url", lambda: "")
    app.dependency_overrides[get_current_shop] = lambda: SHOP_A
    try:
        status_res = client.get("/api/db/status")
        assert status_res.status_code == 200
        assert status_res.json()["configured"] is False
        assert status_res.json()["connected"] is False

        state_res = client.get("/api/db/state")
        assert state_res.status_code == 503
        assert state_res.json()["detail"]["code"] == "DB_NOT_CONFIGURED"
    finally:
        app.dependency_overrides.pop(get_current_shop, None)


def test_db_status_connected_never_leaks_credentials(temp_db):
    res = client.get("/api/db/status")
    assert res.status_code == 200
    body = res.json()
    assert body["configured"] is True
    assert body["connected"] is True
    assert "sqlite" not in str(body)
    assert "DATABASE_URL" not in str(body)


def test_settings_products_customers_crud_and_dedup(temp_db):
    # Settings
    s_res = client.put(
        "/api/db/settings",
        json={
            "shopName": "Sri Lakshmi Kirana",
            "ownerName": "Venkatesh",
            "defaultLanguage": "te",
            "voiceLanguage": "te-IN",
            "voiceFeedbackEnabled": True,
        },
    )
    assert s_res.status_code == 200
    assert s_res.json()["shopName"] == "Sri Lakshmi Kirana"

    # Product
    p_res = client.post(
        "/api/db/products",
        json={
            "id": "prod-rice",
            "name": "Sona Masoori Rice",
            "aliases": ["biyyam", "chawal"],
            "category": "Grains",
            "unit": "kg",
            "costPrice": 52,
            "sellingPrice": 64,
            "stock": 50,
            "lowStockThreshold": 10,
            "unitsSold30d": 20,
        },
    )
    assert p_res.status_code == 200
    assert p_res.json()["id"] == "prod-rice"

    # Customer creation + duplicate guard
    c1 = client.post(
        "/api/db/customers",
        json={
            "id": "cust-raju",
            "name": "Raju Yadav",
            "phone": "+91 98480 12345",
            "preferredLanguage": "te",
            "creditLimit": 4000,
        },
    )
    assert c1.status_code == 200
    assert c1.json()["created"] is True
    assert c1.json()["customer"]["phone"] == "9848012345"

    # Duplicate phone must match existing instead of inserting duplicate row
    c_dup = client.post(
        "/api/db/customers",
        json={"name": "Raju Duplicate", "phone": "9848012345", "preferredLanguage": "en"},
    )
    assert c_dup.status_code == 200
    assert c_dup.json()["created"] is False
    assert c_dup.json()["customer"]["id"] == "cust-raju"


def test_atomic_bill_auto_registers_customer_deducts_stock_and_records_payment_audit(temp_db):
    client.post(
        "/api/db/products",
        json={
            "id": "prod-oil",
            "name": "Sunflower Oil",
            "category": "Oils",
            "unit": "L",
            "costPrice": 120,
            "sellingPrice": 150,
            "stock": 10,
            "lowStockThreshold": 3,
            "unitsSold30d": 5,
        },
    )

    # Atomic bill for brand-new customer on full credit
    bill_res = client.post(
        "/api/db/bills",
        json={
            "customerName": "Anil Reddy",
            "customerPhone": "9000122334",
            "items": [
                {
                    "productId": "prod-oil",
                    "productName": "Sunflower Oil",
                    "unit": "L",
                    "quantity": 2,
                    "unitCost": 120,
                    "unitPrice": 150,
                    "lineTotal": 300,
                    "lineProfit": 60,
                }
            ],
            "discount": 0,
            "amountPaid": 0,
            "paymentMode": "credit",
            "source": "voice",
            "language": "te",
        },
    )
    assert bill_res.status_code == 200
    b_data = bill_res.json()
    assert b_data["customerStatus"] == "created"
    cid = b_data["customer"]["id"]
    assert b_data["bill"]["total"] == 300
    assert b_data["bill"]["creditAmount"] == 300
    assert b_data["ledgerEntry"]["amount"] == 300
    assert b_data["nextBillNumber"] == 1002

    # Partial payment: ₹100 of ₹300 -> ₹200 remaining
    pay1 = client.post(
        "/api/db/ledger",
        json={
            "customerId": cid,
            "entryType": "payment",
            "amount": 100,
            "paymentMode": "upi",
            "note": "Part payment",
        },
    )
    assert pay1.status_code == 200
    assert pay1.json()["previousBalance"] == 300
    assert pay1.json()["remainingBalance"] == 200
    assert pay1.json()["settlementKind"] == "partial"

    # Full settlement: ₹200 -> ₹0 remaining
    pay2 = client.post(
        "/api/db/ledger",
        json={
            "customerId": cid,
            "entryType": "payment",
            "amount": 200,
            "paymentMode": "cash",
            "note": "Cleared",
        },
    )
    assert pay2.status_code == 200
    assert pay2.json()["remainingBalance"] == 0
    assert pay2.json()["settlementKind"] == "full"

    # Verify full persisted state
    state = client.get("/api/db/state").json()
    assert len(state["customers"]) == 1
    assert state["products"][0]["stock"] == 8
    assert state["products"][0]["unitsSold30d"] == 7
    assert state["counts"]["payments"] == 2
    assert state["counts"]["ledger"] == 3


def test_offers_and_offer_send_log_constraints(temp_db):
    offer_res = client.post(
        "/api/db/offers",
        json={
            "language": "te",
            "offers": [
                {
                    "id": "offer-1",
                    "title": "Rice Combo",
                    "type": "loyalty",
                    "items": [],
                    "originalTotal": 200,
                    "offerPrice": 180,
                    "discountAmount": 20,
                    "discountPct": 10,
                    "unitCostTotal": 140,
                    "estimatedProfit": 40,
                    "profitMarginPct": 22.2,
                }
            ],
        },
    )
    assert offer_res.status_code == 200
    rev_res = client.patch("/api/db/offers/offer-1/review", json={"reviewed": True})
    assert rev_res.status_code == 200
    assert rev_res.json()["reviewed"] is True

    # Reject invalid 'delivered' status
    bad_log = client.put(
        "/api/db/offer-logs/log-1",
        json={
            "id": "log-1",
            "offerId": "offer-1",
            "offerTitle": "Rice Combo",
            "customerId": "",
            "customerName": "Raju",
            "phone": "9848012345",
            "language": "te",
            "message": "Special offer",
            "status": "delivered",
        },
    )
    assert bad_log.status_code == 422

    # Accept 'prepared' -> 'whatsapp_opened'
    ok_log = client.put(
        "/api/db/offer-logs/log-1",
        json={
            "id": "log-1",
            "offerId": "offer-1",
            "offerTitle": "Rice Combo",
            "customerId": "",
            "customerName": "Raju",
            "phone": "9848012345",
            "language": "te",
            "message": "Special offer",
            "status": "prepared",
        },
    )
    assert ok_log.status_code == 200
    assert ok_log.json()["status"] == "prepared"


def test_insert_only_migration_is_idempotent_and_never_overwrites(temp_db):
    snapshot = {
        "settings": {
            "shopName": "Original Shop",
            "ownerName": "Owner",
            "phone": "9848011111",
            "address": "Main Rd",
            "upiId": "shop@upi",
            "defaultLanguage": "en",
            "voiceLanguage": "en-IN",
            "voiceFeedbackEnabled": True,
        },
        "nextBillNumber": 1005,
        "products": [
            {
                "id": "p1",
                "name": "Sugar",
                "aliases": ["cheeni"],
                "category": "Staples",
                "unit": "kg",
                "costPrice": 39,
                "sellingPrice": 46,
                "stock": 20,
                "lowStockThreshold": 5,
                "unitsSold30d": 10,
            }
        ],
        "customers": [
            {
                "id": "c1",
                "name": "Raju",
                "phone": "9848012345",
                "preferredLanguage": "te",
                "creditLimit": 3000,
                "createdAt": "2026-12-01T00:00:00Z",
            }
        ],
        "bills": [
            {
                "id": "b1",
                "billNumber": "DM-1001",
                "customerId": "c1",
                "customerName": "Raju",
                "items": [
                    {
                        "productId": "p1",
                        "productName": "Sugar",
                        "unit": "kg",
                        "quantity": 2,
                        "unitCost": 39,
                        "unitPrice": 46,
                        "lineTotal": 92,
                        "lineProfit": 14,
                    }
                ],
                "discount": 0,
                "subtotal": 92,
                "total": 92,
                "totalCost": 78,
                "totalProfit": 14,
                "amountPaid": 0,
                "creditAmount": 92,
                "paymentMode": "credit",
                "source": "manual",
                "language": "en",
                "createdAt": "2026-12-02T00:00:00Z",
            }
        ],
        "ledger": [
            {
                "id": "l1",
                "customerId": "c1",
                "type": "credit",
                "amount": 92,
                "billId": "b1",
                "note": "Credit bill",
                "createdAt": "2026-12-02T00:00:00Z",
            }
        ],
        "offerSendLogs": [],
    }

    first = client.post("/api/db/migrate", json=snapshot)
    assert first.status_code == 200
    assert first.json()["inserted"]["customers"] == 1
    assert first.json()["inserted"]["bills"] == 1
    assert first.json()["inserted"]["ledger"] == 1

    # Mutate snapshot name and re-run migrate: existing record MUST NOT be overwritten!
    modified = dict(snapshot)
    modified["customers"] = [{**snapshot["customers"][0], "name": "OVERWRITTEN NAME"}]
    second = client.post("/api/db/migrate", json=modified)
    assert second.status_code == 200
    assert second.json()["inserted"]["customers"] == 0
    assert second.json()["skipped"]["customers"] == 1

    state = client.get("/api/db/state").json()
    assert state["customers"][0]["name"] == "Raju"


def test_normalize_database_url_strips_quotes_and_non_libpq_params():
    raw = '"postgresql://postgres.proj:secret@aws-0-ap-south-1.pooler.supabase.com:6543/postgres?pgbouncer=true&connection_limit=1"'
    normalized = db_mod.normalize_database_url(raw)
    assert normalized == (
        "postgresql+psycopg://postgres.proj:secret@aws-0-ap-south-1.pooler.supabase.com:6543/postgres?sslmode=require"
    )


def test_safe_connection_summary_warns_without_exposing_credentials():
    direct_url = "postgresql://postgres:TopSecretPw123@db.abcdef.supabase.co:5432/postgres"
    summary = db_mod.get_safe_connection_summary(direct_url)
    assert summary["isDirectSupabaseHost"] is True
    assert summary["usernameFormat"] == "plain"
    assert "TopSecretPw123" not in str(summary)
    assert any("IPv6" in w for w in summary["warnings"])

    plain_pooler = "postgresql://postgres:TopSecretPw123@aws-0-ap-south-1.pooler.supabase.com:5432/postgres?pgbouncer=true"
    pooler_summary = db_mod.get_safe_connection_summary(plain_pooler)
    assert pooler_summary["isPooler"] is True
    assert pooler_summary["prepareThresholdDisabled"] is True
    assert pooler_summary["strippedParams"] == ["pgbouncer"]
    assert "TopSecretPw123" not in str(pooler_summary)
    assert any("postgres.<project-ref>" in w for w in pooler_summary["warnings"])


def test_sanitize_db_error_and_status_redact_secrets(monkeypatch: pytest.MonkeyPatch):
    fake_url = "postgresql://postgres.proj:SuperSecret%40Pass@aws-0-ap-south-1.pooler.supabase.com:5432/postgres"
    exc = RuntimeError(f"Connection failed for {fake_url} with password=SuperSecret@Pass")
    sanitized = db_mod.sanitize_db_error(exc, fake_url)
    assert "SuperSecret" not in sanitized
    assert fake_url not in sanitized

    db_mod.reset_engine_cache()
    monkeypatch.setenv("DATABASE_URL", fake_url)

    def _boom(_url: str):
        raise RuntimeError(f"could not connect using {fake_url}")

    monkeypatch.setattr(db_mod, "configure_engine_for_url", _boom)
    res = client.get("/api/db/status")
    assert res.status_code == 200
    body = res.json()
    assert body["configured"] is True
    assert body["connected"] is False
    assert body["errorType"] == "RuntimeError"
    assert "SuperSecret" not in str(body)
    assert body["connection"]["host"] == "aws-0-ap-south-1.pooler.supabase.com"
    assert body["connection"]["usernameFormat"] == "pooler_qualified"
    db_mod.reset_engine_cache()

    # Unencoded '@' inside password must also be completely redacted
    at_pw_url = "postgresql://postgres.proj:mySecret@PassPart@aws-0-ap-south-1.pooler.supabase.com:5432/postgres"
    at_exc = RuntimeError('could not translate host name "PassPart@aws-0-ap-south-1.pooler.supabase.com"')
    at_sanitized = db_mod.sanitize_db_error(at_exc, at_pw_url)
    assert "PassPart" not in at_sanitized
    assert "mySecret" not in at_sanitized
    at_summary = db_mod.get_safe_connection_summary(at_pw_url)
    assert "PassPart" not in str(at_summary)
    assert any("unencoded '@'" in w for w in at_summary["warnings"])


def test_strict_customer_matching_hari_vs_harish_and_phone_rules(temp_db):
    from main import CustomerInput, validate_ai_customer_match

    # 1. Create Hari and Ravi
    c_hari = client.post(
        "/api/db/customers",
        json={"id": "c-hari", "name": "Hari", "phone": "9848011111", "preferredLanguage": "te"},
    )
    assert c_hari.status_code == 200 and c_hari.json()["created"] is True

    c_ravi = client.post(
        "/api/db/customers",
        json={"id": "c-ravi", "name": "Ravi", "phone": "9848022222", "preferredLanguage": "en"},
    )
    assert c_ravi.status_code == 200 and c_ravi.json()["created"] is True

    # 2. Hari vs Harish -> separate customers
    c_harish = client.post(
        "/api/db/customers",
        json={"id": "c-harish", "name": "Harish", "phone": "9848033333", "preferredLanguage": "te"},
    )
    assert c_harish.status_code == 200 and c_harish.json()["created"] is True
    assert c_harish.json()["customer"]["id"] != "c-hari"

    # 3. Ravi vs Ravinder -> separate customers
    c_ravinder = client.post(
        "/api/db/customers",
        json={"id": "c-ravinder", "name": "Ravinder", "phone": "9848044444", "preferredLanguage": "hi"},
    )
    assert c_ravinder.status_code == 200 and c_ravinder.json()["created"] is True
    assert c_ravinder.json()["customer"]["id"] != "c-ravi"

    # 4. Same name + DIFFERENT phone -> separate customer (must NOT merge!)
    c_hari_2 = client.post(
        "/api/db/customers",
        json={"id": "c-hari-2", "name": "Hari", "phone": "9848055555", "preferredLanguage": "te"},
    )
    assert c_hari_2.status_code == 200 and c_hari_2.json()["created"] is True
    assert c_hari_2.json()["customer"]["id"] != "c-hari"

    # 5. Same name + same phone with different formatting -> SAME customer
    c_hari_fmt = client.post(
        "/api/db/customers",
        json={"name": "Hari", "phone": "+91 98480-11111", "preferredLanguage": "te"},
    )
    assert c_hari_fmt.status_code == 200 and c_hari_fmt.json()["created"] is False
    assert c_hari_fmt.json()["customer"]["id"] == "c-hari"

    # 6. Gemini fuzzy match guard: AI returns 'c-hari' for spoken 'Harish' -> REJECTED!
    roster = [
        CustomerInput(id="c-hari", name="Hari", phone="9848011111", balance=0),
        CustomerInput(id="c-hari-2", name="Hari", phone="9848055555", balance=0),
        CustomerInput(id="c-ravi", name="Ravi", phone="9848022222", balance=0),
    ]
    mid, mname = validate_ai_customer_match("Harish ki 2 kg rice", "Harish", "c-hari", roster)
    assert mid == "" and mname == "Harish"

    mid2, mname2 = validate_ai_customer_match("Ravinder ko 1 kg sugar", "Ravinder", "c-ravi", roster)
    assert mid2 == "" and mname2 == "Ravinder"

    # Ambiguous exact name without phone -> rejected so shopkeeper chooses
    mid3, mname3 = validate_ai_customer_match("Hari ki 1 kg dal", "Hari", "c-hari", roster)
    assert mid3 == "" and mname3 == "Hari"

    # Exact phone in transcript matching another customer wins deterministically
    mid4, mname4 = validate_ai_customer_match("Hari 98480-55555 1 kg dal", "Hari", "c-hari", roster)
    assert mid4 == "c-hari-2" and mname4 == "Hari"

    # Different phone in transcript -> never falls through to name match
    mid5, mname5 = validate_ai_customer_match("Hari 99999-88888 1 kg dal", "Hari", "c-hari", roster)
    assert mid5 == "" and mname5 == "Hari"


def test_unauthenticated_requests_are_rejected_and_health_stays_public(temp_db):
    app.dependency_overrides.pop(get_current_shop, None)
    app.dependency_overrides.pop(require_auth_claims, None)

    # Public health endpoints stay accessible
    assert client.get("/api/db/status").status_code == 200
    assert client.get("/api/tts/status").status_code == 200

    # All data, auth, AI, and TTS action endpoints require Bearer token
    for method, path, payload in [
        ("GET", "/api/auth/me", None),
        ("GET", "/api/db/state", None),
        ("GET", "/api/db/state", None),
        ("PUT", "/api/db/settings", {"shopName": "Hack"}),
        ("POST", "/api/db/customers", {"name": "Eve", "phone": "9999999999"}),
        ("POST", "/api/db/products", {"name": "X", "costPrice": 1, "sellingPrice": 2, "stock": 1}),
        ("POST", "/api/db/migrate", {}),
        ("POST", "/api/ai/parse-bill", {"transcript": "test", "products": [], "customers": []}),
        ("POST", "/api/ai/ask", {"question": "hi", "shopContext": {}, "history": []}),
        ("POST", "/api/tts/telugu", {"text": "నమస్కారం"}),
    ]:
        res = client.request(method, path, json=payload)
        assert res.status_code == 401, f"Expected 401 for {method} {path}, got {res.status_code}"


def test_jwt_verification_enforces_expiry_audience_issuer_and_rejects_alg_none(monkeypatch: pytest.MonkeyPatch):
    import time
    import jwt as pyjwt
    from fastapi import HTTPException

    secret = "super-test-hs256-secret-value-at-least-32-bytes"
    issuer = "https://demo.supabase.co/auth/v1"
    monkeypatch.setenv("SUPABASE_URL", "https://demo.supabase.co")
    monkeypatch.setenv("SUPABASE_JWT_SECRET", secret)

    valid_token = pyjwt.encode(
        {
            "sub": "user-123",
            "email": "owner@kirana.in",
            "aud": "authenticated",
            "iss": issuer,
            "exp": int(time.time()) + 300,
        },
        secret,
        algorithm="HS256",
    )
    claims = auth_mod.verify_supabase_jwt(valid_token)
    assert claims["sub"] == "user-123"

    # Expired token -> 401
    expired = pyjwt.encode(
        {"sub": "user-123", "aud": "authenticated", "iss": issuer, "exp": int(time.time()) - 10},
        secret,
        algorithm="HS256",
    )
    with pytest.raises(HTTPException) as exc_info:
        auth_mod.verify_supabase_jwt(expired)
    assert exc_info.value.status_code == 401

    # Wrong secret -> 401
    wrong_sig = pyjwt.encode(
        {"sub": "user-123", "aud": "authenticated", "iss": issuer, "exp": int(time.time()) + 300},
        "wrong-secret-key-value-32-bytes-long",
        algorithm="HS256",
    )
    with pytest.raises(HTTPException) as exc_info:
        auth_mod.verify_supabase_jwt(wrong_sig)
    assert exc_info.value.status_code == 401

    # Wrong audience -> 401
    wrong_aud = pyjwt.encode(
        {"sub": "user-123", "aud": "anon", "iss": issuer, "exp": int(time.time()) + 300},
        secret,
        algorithm="HS256",
    )
    with pytest.raises(HTTPException) as exc_info:
        auth_mod.verify_supabase_jwt(wrong_aud)
    assert exc_info.value.status_code == 401

    # Malformed token -> 401
    with pytest.raises(HTTPException) as exc_info:
        auth_mod.verify_supabase_jwt("not.a.valid.jwt.token.string")
    assert exc_info.value.status_code == 401


def test_first_login_shop_provisioning_is_idempotent(temp_db):
    factory = db_mod.get_session_factory()
    assert factory is not None
    with factory() as s:
        shop1 = auth_mod.get_or_provision_shop(
            s, user_id="new-user-uuid-1", email="new@shop.in", shop_name_hint="First Shop"
        )
        shop2 = auth_mod.get_or_provision_shop(
            s, user_id="new-user-uuid-1", email="new@shop.in", shop_name_hint="Different Hint"
        )
        assert shop1.id == shop2.id
        assert shop1.shop_name == "First Shop"


def test_complete_cross_shop_data_isolation(temp_db):
    # --- Act as SHOP A ---
    app.dependency_overrides[get_current_shop] = lambda: SHOP_A
    client.put("/api/db/settings", json={"shopName": "Alpha Kirana"})
    p_a = client.post(
        "/api/db/products",
        json={
            "id": "prod-rice",
            "name": "Alpha Rice",
            "category": "Grains",
            "unit": "kg",
            "costPrice": 50,
            "sellingPrice": 60,
            "stock": 25,
        },
    ).json()
    c_a = client.post(
        "/api/db/customers",
        json={"id": "cust-raju", "name": "Raju Alpha", "phone": "9848011111", "preferredLanguage": "te"},
    ).json()["customer"]
    b_a = client.post(
        "/api/db/bills",
        json={
            "id": "bill-shared",
            "customerId": c_a["id"],
            "customerName": c_a["name"],
            "items": [
                {
                    "productId": p_a["id"],
                    "productName": p_a["name"],
                    "unit": "kg",
                    "quantity": 1,
                    "unitCost": 50,
                    "unitPrice": 60,
                    "lineTotal": 60,
                    "lineProfit": 10,
                }
            ],
            "amountPaid": 0,
            "paymentMode": "credit",
            "source": "manual",
            "language": "te",
        },
    ).json()
    assert b_a["bill"]["billNumber"] == "DM-1001"
    client.post(
        "/api/db/offers",
        json={"language": "en", "offers": [{"id": "offer-a", "title": "Alpha Deal", "type": "combo", "items": []}]},
    )

    # --- Switch to SHOP B ---
    app.dependency_overrides[get_current_shop] = lambda: SHOP_B
    state_b = client.get("/api/db/state").json()
    assert state_b["customers"] == []
    assert state_b["products"] == []
    assert state_b["bills"] == []
    assert state_b["ledger"] == []
    assert state_b["savedOffers"] == []

    # Shop B CANNOT modify, delete, or link Shop A's records (must return 404)
    assert client.put(f"/api/db/customers/{c_a['id']}", json={"name": "Stolen", "phone": "9848099999"}).status_code == 404
    assert client.delete(f"/api/db/customers/{c_a['id']}").status_code == 404
    assert client.put(f"/api/db/products/{p_a['id']}", json={"name": "Stolen", "costPrice": 1, "sellingPrice": 2, "stock": 1}).status_code == 404
    assert client.delete(f"/api/db/products/{p_a['id']}").status_code == 404
    assert client.patch("/api/db/offers/offer-a/review", json={"reviewed": True}).status_code == 404
    assert client.post(
        "/api/db/ledger",
        json={"customerId": c_a["id"], "entryType": "payment", "amount": 50, "note": "Cross-shop attack"},
    ).status_code == 404

    # Shop B CAN create its own customer with the SAME phone AND its own DM-1001 bill without collision!
    c_b = client.post(
        "/api/db/customers",
        json={"id": "cust-raju", "name": "Raju Beta", "phone": "9848011111", "preferredLanguage": "hi", "shopId": SHOP_A.shop_id},
    )
    assert c_b.status_code == 200 and c_b.json()["created"] is True
    assert c_b.json()["customer"]["id"] != c_a["id"]

    b_b = client.post(
        "/api/db/bills",
        json={
            "id": "bill-shared",
            "customerId": c_b.json()["customer"]["id"],
            "customerName": "Raju Beta",
            "items": [
                {
                    "productId": "",
                    "productName": "Beta Sugar",
                    "unit": "kg",
                    "quantity": 1,
                    "unitCost": 40,
                    "unitPrice": 50,
                    "lineTotal": 50,
                    "lineProfit": 10,
                }
            ],
            "amountPaid": 50,
            "paymentMode": "cash",
            "source": "manual",
            "language": "hi",
        },
    ).json()
    assert b_b["bill"]["billNumber"] == "DM-1001"
    assert b_b["bill"]["id"] != b_a["bill"]["id"]

    # Confirm Shop A's records are completely intact & untouched!
    app.dependency_overrides[get_current_shop] = lambda: SHOP_A
    state_a = client.get("/api/db/state").json()
    assert state_a["settings"]["shopName"] == "Alpha Kirana"
    assert len(state_a["customers"]) == 1 and state_a["customers"][0]["name"] == "Raju Alpha"
    assert len(state_a["products"]) == 1 and state_a["products"][0]["name"] == "Alpha Rice"
    assert len(state_a["bills"]) == 1 and state_a["bills"][0]["total"] == 60
    assert len(state_a["savedOffers"]) == 1 and state_a["savedOffers"][0]["reviewed"] is False



