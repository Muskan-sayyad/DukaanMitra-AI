"""Multi-shop isolated transactional database repository for DukaanMitra AI.

Security & design rules:
- EVERY function requires a non-empty `shop_id` derived server-side from a verified JWT.
  Functions fail closed (raise ValueError) if `shop_id` is missing.
- EVERY query, update, delete, and foreign-key lookup filters explicitly by `row.shop_id == shop_id`.
  Cross-shop IDs are treated as non-existent (never read, modified, or linked).
- Customer balance is ALWAYS derived from shop-scoped ledger_entries (sum(credit) - sum(payment)).
- payments rows mirror payment ledger_entries 1-to-1 for audit metadata (never double-counted).
- Strict customer matching: phone-first without falling through to name; unambiguous exact full name only.
- migrate_snapshot() is strictly INSERT-ONLY within the authenticated shop (never overwrites or deletes).
"""

from __future__ import annotations

import re
import uuid
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import desc, func, select
from sqlalchemy.orm import Session, selectinload

try:
    from models import (
        BillItemRow,
        BillRow,
        CustomerRow,
        LedgerEntryRow,
        OfferRow,
        OfferSendLogRow,
        PaymentRow,
        ProductRow,
        ShopSettingsRow,
    )
except ImportError:
    from server.models import (  # type: ignore[no-redef]
        BillItemRow,
        BillRow,
        CustomerRow,
        LedgerEntryRow,
        OfferRow,
        OfferSendLogRow,
        PaymentRow,
        ProductRow,
        ShopSettingsRow,
    )

_HONORIFICS = {
    "mr", "mrs", "ms", "miss", "dr", "shri", "sri", "smt", "ji", "garu",
    "andi", "bhai", "bhaiya", "anna", "akka", "sir", "madam",
    "जी", "श्री", "श्रीमती", "గారు", "అండి", "శ్రీ", "శ్రీమతి",
}
_WALK_IN_NAMES = {
    "", "walk in", "walk in customer", "walkin", "walkin customer",
    "customer", "cash customer", "unknown", "unknown customer", "na", "n a", "none",
}
_NON_WORD_RE = re.compile(r"[^\w\s\u0900-\u097F\u0C00-\u0C7F]+", re.UNICODE)


def _require_shop_id(shop_id: str) -> str:
    clean = str(shop_id or "").strip()
    if not clean:
        raise ValueError("shop_id is required for every repository operation.")
    return clean


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _round_money(value: float) -> float:
    return round(float(value), 2)


def _uid(prefix: str) -> str:
    return f"{prefix}-{uuid.uuid4().hex[:12]}"


def _shop_scoped_id(session: Session, model: Any, shop_id: str, requested_id: str | None, prefix: str) -> str:
    """Use requested_id if unused or already owned by shop_id; otherwise generate a collision-free ID."""
    candidate = str(requested_id or "").strip()
    if not candidate:
        return _uid(prefix)
    existing = session.get(model, candidate)
    if existing is None or existing.shop_id == shop_id:
        return candidate
    # Different shop owns `candidate` — never collide or expose it; allocate shop-prefixed ID.
    return f"{shop_id[:8]}-{candidate}"[:160]


def normalize_phone(phone: str | None) -> str:
    if not phone:
        return ""
    digits = re.sub(r"\D", "", phone)
    if len(digits) == 10:
        return digits
    if len(digits) == 11 and digits.startswith("0"):
        return digits[1:]
    if len(digits) == 12 and digits.startswith("91"):
        return digits[2:]
    if len(digits) > 10:
        return digits[-10:]
    return ""


def normalize_name(name: str | None) -> str:
    if not name:
        return ""
    cleaned = _NON_WORD_RE.sub(" ", name.strip().lower())
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    if not cleaned:
        return ""
    tokens = cleaned.split(" ")
    while len(tokens) > 1 and tokens[0] in _HONORIFICS:
        tokens.pop(0)
    while len(tokens) > 1 and tokens[-1] in _HONORIFICS:
        tokens.pop()
    return " ".join(tokens)


def is_walk_in_name(name: str | None) -> bool:
    return normalize_name(name) in _WALK_IN_NAMES


def _get_owned(session: Session, model: Any, shop_id: str, row_id: str | None) -> Any | None:
    if not row_id:
        return None
    row = session.get(model, str(row_id))
    if row is None or row.shop_id != shop_id:
        return None
    return row


def _find_customer_match(
    session: Session,
    shop_id: str,
    *,
    customer_id: str | None = None,
    name: str | None = None,
    phone: str | None = None,
    exclude_id: str | None = None,
) -> CustomerRow | None:
    """Strict shop-scoped customer matching (never partial/fuzzy):
    1. Exact explicit customer_id match belonging to shop_id.
    2. If a valid 10-digit phone is provided: match ONLY by exact normalized phone in shop_id.
       Never fall through to name (same name + different phone stays separate).
    3. If NO phone is provided: match ONLY by exact normalized full name in shop_id when unambiguous (1 match).
    """
    shop_id = _require_shop_id(shop_id)
    if customer_id and customer_id != exclude_id:
        found = _get_owned(session, CustomerRow, shop_id, customer_id)
        if found is not None:
            return found

    norm_phone = normalize_phone(phone)
    if norm_phone:
        stmt = select(CustomerRow).where(
            CustomerRow.shop_id == shop_id,
            CustomerRow.phone == norm_phone,
        )
        if exclude_id:
            stmt = stmt.where(CustomerRow.id != exclude_id)
        return session.execute(stmt).scalar_one_or_none()

    if name and not is_walk_in_name(name):
        target = normalize_name(name)
        if target:
            stmt = select(CustomerRow).where(CustomerRow.shop_id == shop_id)
            if exclude_id:
                stmt = stmt.where(CustomerRow.id != exclude_id)
            matches = [row for row in session.execute(stmt).scalars() if normalize_name(row.name) == target]
            if len(matches) == 1:
                return matches[0]

    return None


def compute_customer_balance(session: Session, shop_id: str, customer_id: str) -> float:
    shop_id = _require_shop_id(shop_id)
    entries = (
        session.execute(
            select(LedgerEntryRow).where(
                LedgerEntryRow.shop_id == shop_id,
                LedgerEntryRow.customer_id == customer_id,
            )
        )
        .scalars()
        .all()
    )
    total = sum(e.amount if e.entry_type == "credit" else -e.amount for e in entries)
    return _round_money(max(0.0, total))


# ---------- Serializers (match frontend TypeScript interfaces 1-to-1) ----------


def serialize_settings(row: ShopSettingsRow) -> dict[str, Any]:
    return {
        "shopName": row.shop_name,
        "ownerName": row.owner_name,
        "phone": row.phone,
        "address": row.address,
        "upiId": row.upi_id,
        "defaultLanguage": row.default_language,
        "voiceLanguage": row.voice_language,
        "voiceFeedbackEnabled": bool(row.voice_feedback_enabled),
    }


def serialize_customer(row: CustomerRow) -> dict[str, Any]:
    return {
        "id": row.id,
        "name": row.name,
        "phone": row.phone,
        "preferredLanguage": row.preferred_language,
        "address": row.address or "",
        "creditLimit": float(row.credit_limit),
        "notes": row.notes or "",
        "createdAt": row.created_at,
    }


def serialize_product(row: ProductRow) -> dict[str, Any]:
    return {
        "id": row.id,
        "name": row.name,
        "aliases": list(row.aliases or []),
        "category": row.category,
        "unit": row.unit,
        "costPrice": float(row.cost_price),
        "sellingPrice": float(row.selling_price),
        "stock": float(row.stock),
        "lowStockThreshold": float(row.low_stock_threshold),
        "unitsSold30d": float(row.units_sold_30d),
    }


def serialize_bill(row: BillRow) -> dict[str, Any]:
    return {
        "id": row.id,
        "billNumber": row.bill_number,
        "customerId": row.customer_id,
        "customerName": row.customer_name,
        "items": [
            {
                "productId": item.product_id or "",
                "productName": item.product_name,
                "unit": item.unit,
                "quantity": float(item.quantity),
                "unitCost": float(item.unit_cost),
                "unitPrice": float(item.unit_price),
                "lineTotal": float(item.line_total),
                "lineProfit": float(item.line_profit),
            }
            for item in row.items
        ],
        "discount": float(row.discount),
        "subtotal": float(row.subtotal),
        "total": float(row.total),
        "totalCost": float(row.total_cost),
        "totalProfit": float(row.total_profit),
        "amountPaid": float(row.amount_paid),
        "creditAmount": float(row.credit_amount),
        "paymentMode": row.payment_mode,
        "source": row.source,
        "rawCommand": row.raw_command,
        "language": row.language,
        "createdAt": row.created_at,
    }


def serialize_ledger_entry(row: LedgerEntryRow) -> dict[str, Any]:
    data: dict[str, Any] = {
        "id": row.id,
        "customerId": row.customer_id,
        "type": row.entry_type,
        "amount": float(row.amount),
        "note": row.note,
        "createdAt": row.created_at,
    }
    if row.payment_mode:
        data["paymentMode"] = row.payment_mode
    if row.bill_id:
        data["billId"] = row.bill_id
    return data


def serialize_offer_send_log(row: OfferSendLogRow) -> dict[str, Any]:
    data: dict[str, Any] = {
        "id": row.id,
        "offerId": row.offer_id,
        "offerTitle": row.offer_title,
        "customerId": row.customer_id or "",
        "customerName": row.customer_name,
        "phone": row.phone,
        "language": row.language,
        "message": row.message,
        "status": row.status,
        "preparedAt": row.prepared_at,
    }
    if row.opened_at:
        data["openedAt"] = row.opened_at
    return data


def serialize_offer(row: OfferRow) -> dict[str, Any]:
    return {
        "id": row.id,
        "title": row.title,
        "type": row.type,
        "items": list(row.items or []),
        "originalTotal": float(row.original_total),
        "offerPrice": float(row.offer_price),
        "discountAmount": float(row.discount_amount),
        "discountPct": float(row.discount_pct),
        "unitCostTotal": float(row.unit_cost_total),
        "estimatedProfit": float(row.estimated_profit),
        "profitMarginPct": float(row.profit_margin_pct),
        "reasoning": row.reasoning,
        "targetAudience": row.target_audience,
        "promoMessage": row.promo_message,
        "targetCustomerIds": list(row.target_customer_ids or []),
        "targetCustomerNames": list(row.target_customer_names or []),
        "validityDays": row.validity_days,
        "validUntil": row.valid_until,
        "estimatedBusinessBenefit": row.estimated_business_benefit,
        "profitSafetyStatus": row.profit_safety_status,
        "stockAvailable": bool(row.stock_available),
        "maxBundlesInStock": row.max_bundles_in_stock,
        "safetyNotes": list(row.safety_notes or []),
        "language": row.language,
        "reviewed": bool(row.reviewed),
        "createdAt": row.created_at,
    }


def _get_or_create_settings(session: Session, shop_id: str) -> ShopSettingsRow:
    shop_id = _require_shop_id(shop_id)
    row = session.execute(
        select(ShopSettingsRow).where(ShopSettingsRow.shop_id == shop_id)
    ).scalar_one_or_none()
    if row is not None:
        return row
    row = ShopSettingsRow(
        id=f"{shop_id}:default",
        shop_id=shop_id,
        shop_name="My Kirana Shop",
        owner_name="Shopkeeper",
        phone="",
        address="",
        upi_id="",
        default_language="en",
        voice_language="en-IN",
        voice_feedback_enabled=True,
        next_bill_number=1001,
        updated_at=_now_iso(),
    )
    session.add(row)
    session.flush()
    return row


def get_table_counts(session: Session, shop_id: str) -> dict[str, int]:
    shop_id = _require_shop_id(shop_id)
    return {
        "settings": session.execute(
            select(func.count()).select_from(ShopSettingsRow).where(ShopSettingsRow.shop_id == shop_id)
        ).scalar_one(),
        "customers": session.execute(
            select(func.count()).select_from(CustomerRow).where(CustomerRow.shop_id == shop_id)
        ).scalar_one(),
        "products": session.execute(
            select(func.count()).select_from(ProductRow).where(ProductRow.shop_id == shop_id)
        ).scalar_one(),
        "bills": session.execute(
            select(func.count()).select_from(BillRow).where(BillRow.shop_id == shop_id)
        ).scalar_one(),
        "billItems": session.execute(
            select(func.count()).select_from(BillItemRow).where(BillItemRow.shop_id == shop_id)
        ).scalar_one(),
        "ledger": session.execute(
            select(func.count()).select_from(LedgerEntryRow).where(LedgerEntryRow.shop_id == shop_id)
        ).scalar_one(),
        "payments": session.execute(
            select(func.count()).select_from(PaymentRow).where(PaymentRow.shop_id == shop_id)
        ).scalar_one(),
        "offers": session.execute(
            select(func.count()).select_from(OfferRow).where(OfferRow.shop_id == shop_id)
        ).scalar_one(),
        "offerSendLogs": session.execute(
            select(func.count()).select_from(OfferSendLogRow).where(OfferSendLogRow.shop_id == shop_id)
        ).scalar_one(),
    }


def get_full_state(session: Session, shop_id: str) -> dict[str, Any]:
    shop_id = _require_shop_id(shop_id)
    counts = get_table_counts(session, shop_id)
    settings_row = session.execute(
        select(ShopSettingsRow).where(ShopSettingsRow.shop_id == shop_id)
    ).scalar_one_or_none()
    # A brand-new shop has default settings row; consider hasData true when settings exist OR any domain rows exist.
    has_data = settings_row is not None or any(
        counts[k] > 0 for k in ("customers", "products", "bills", "ledger", "offerSendLogs", "offers")
    )

    products = (
        session.execute(
            select(ProductRow).where(ProductRow.shop_id == shop_id).order_by(ProductRow.name.asc())
        )
        .scalars()
        .all()
    )
    customers = (
        session.execute(
            select(CustomerRow)
            .where(CustomerRow.shop_id == shop_id)
            .order_by(desc(CustomerRow.created_at))
        )
        .scalars()
        .all()
    )
    bills = (
        session.execute(
            select(BillRow)
            .where(BillRow.shop_id == shop_id)
            .options(selectinload(BillRow.items))
            .order_by(desc(BillRow.created_at))
        )
        .scalars()
        .all()
    )
    ledger = (
        session.execute(
            select(LedgerEntryRow)
            .where(LedgerEntryRow.shop_id == shop_id)
            .order_by(desc(LedgerEntryRow.created_at))
        )
        .scalars()
        .all()
    )
    offer_logs = (
        session.execute(
            select(OfferSendLogRow)
            .where(OfferSendLogRow.shop_id == shop_id)
            .order_by(desc(OfferSendLogRow.prepared_at))
        )
        .scalars()
        .all()
    )
    offers = (
        session.execute(
            select(OfferRow)
            .where(OfferRow.shop_id == shop_id)
            .order_by(desc(OfferRow.created_at))
        )
        .scalars()
        .all()
    )

    return {
        "hasData": has_data,
        "counts": counts,
        "settings": serialize_settings(settings_row) if settings_row else None,
        "nextBillNumber": settings_row.next_bill_number if settings_row else 1001,
        "products": [serialize_product(p) for p in products],
        "customers": [serialize_customer(c) for c in customers],
        "bills": [serialize_bill(b) for b in bills],
        "ledger": [serialize_ledger_entry(l) for l in ledger],
        "offerSendLogs": [serialize_offer_send_log(o) for o in offer_logs],
        "savedOffers": [serialize_offer(o) for o in offers],
    }


# ---------- Settings ----------


def update_settings(session: Session, shop_id: str, patch: dict[str, Any]) -> dict[str, Any]:
    shop_id = _require_shop_id(shop_id)
    row = _get_or_create_settings(session, shop_id)
    field_map = {
        "shopName": "shop_name",
        "ownerName": "owner_name",
        "phone": "phone",
        "address": "address",
        "upiId": "upi_id",
        "defaultLanguage": "default_language",
        "voiceLanguage": "voice_language",
        "voiceFeedbackEnabled": "voice_feedback_enabled",
    }
    for api_key, col in field_map.items():
        if api_key in patch and patch[api_key] is not None:
            setattr(row, col, patch[api_key])
    row.updated_at = _now_iso()
    session.commit()
    session.refresh(row)
    return serialize_settings(row)


# ---------- Products ----------


def upsert_product(session: Session, shop_id: str, data: dict[str, Any], *, is_update: bool = False) -> dict[str, Any]:
    shop_id = _require_shop_id(shop_id)
    now = _now_iso()
    requested_id = str(data.get("id") or "").strip()

    if is_update and requested_id:
        existing_any = session.get(ProductRow, requested_id)
        if existing_any is not None and existing_any.shop_id != shop_id:
            raise KeyError("Product not found.")
        row = existing_any
        pid = requested_id
    else:
        pid = _shop_scoped_id(session, ProductRow, shop_id, requested_id, "prod")
        row = _get_owned(session, ProductRow, shop_id, pid)

    if row is None:
        row = ProductRow(id=pid, shop_id=shop_id, updated_at=now)
        session.add(row)
    row.name = str(data["name"]).strip()
    row.aliases = list(data.get("aliases") or [])
    row.category = str(data.get("category") or "General").strip() or "General"
    row.unit = str(data.get("unit") or "piece")
    row.cost_price = max(0.0, float(data["costPrice"]))
    row.selling_price = max(0.0, float(data["sellingPrice"]))
    row.stock = max(0.0, float(data["stock"]))
    row.low_stock_threshold = max(0.0, float(data.get("lowStockThreshold", 5)))
    row.units_sold_30d = max(0.0, float(data.get("unitsSold30d", 0)))
    row.updated_at = now
    session.commit()
    session.refresh(row)
    return serialize_product(row)


def delete_product(session: Session, shop_id: str, product_id: str) -> bool:
    shop_id = _require_shop_id(shop_id)
    row = _get_owned(session, ProductRow, shop_id, product_id)
    if row is None:
        return False
    session.delete(row)
    session.commit()
    return True


# ---------- Customers ----------


def create_customer(session: Session, shop_id: str, data: dict[str, Any]) -> tuple[dict[str, Any], bool]:
    """Create customer in shop_id if no strict match exists in shop_id. Returns (customer, created)."""
    shop_id = _require_shop_id(shop_id)
    norm_phone = normalize_phone(data.get("phone"))
    existing = _find_customer_match(
        session,
        shop_id,
        customer_id=data.get("id"),
        name=data.get("name"),
        phone=norm_phone,
    )
    if existing:
        return serialize_customer(existing), False

    cid = _shop_scoped_id(session, CustomerRow, shop_id, data.get("id"), "cust")
    now = _now_iso()
    row = CustomerRow(
        id=cid,
        shop_id=shop_id,
        name=str(data["name"]).strip(),
        phone=norm_phone,
        preferred_language=str(data.get("preferredLanguage") or "en"),
        address=str(data.get("address") or "").strip() or None,
        credit_limit=max(0.0, float(data.get("creditLimit", 3000))),
        notes=str(data.get("notes") or "").strip() or None,
        created_at=str(data.get("createdAt") or now),
        updated_at=now,
    )
    session.add(row)
    session.commit()
    session.refresh(row)
    return serialize_customer(row), True


def update_customer(session: Session, shop_id: str, customer_id: str, data: dict[str, Any]) -> dict[str, Any]:
    shop_id = _require_shop_id(shop_id)
    row = _get_owned(session, CustomerRow, shop_id, customer_id)
    if row is None:
        raise KeyError("Customer not found.")
    norm_phone = normalize_phone(data.get("phone"))
    dup = _find_customer_match(
        session,
        shop_id,
        name=data.get("name"),
        phone=norm_phone,
        exclude_id=customer_id,
    )
    if dup is not None:
        raise ValueError(f"Matches existing customer '{dup.name}'.")

    row.name = str(data["name"]).strip()
    row.phone = norm_phone
    row.preferred_language = str(data.get("preferredLanguage") or row.preferred_language)
    row.address = str(data.get("address") or "").strip() or None
    row.credit_limit = max(0.0, float(data.get("creditLimit", row.credit_limit)))
    row.notes = str(data.get("notes") or "").strip() or None
    row.updated_at = _now_iso()
    session.commit()
    session.refresh(row)
    return serialize_customer(row)


def delete_customer(session: Session, shop_id: str, customer_id: str) -> bool:
    shop_id = _require_shop_id(shop_id)
    row = _get_owned(session, CustomerRow, shop_id, customer_id)
    if row is None:
        return False
    session.delete(row)
    session.commit()
    return True


# ---------- Atomic Bills, Items, Stock Deduction & Credit Ledger ----------


def create_bill_atomic(session: Session, shop_id: str, payload: dict[str, Any]) -> dict[str, Any]:
    """Create a bill inside shop_id atomically (strict ownership checks on customer & products)."""
    shop_id = _require_shop_id(shop_id)
    items_input: list[dict[str, Any]] = payload.get("items") or []
    if not items_input:
        raise ValueError("Bill must contain at least one item.")

    settings_row = _get_or_create_settings(session, shop_id)
    now = _now_iso()
    bill_id = _shop_scoped_id(session, BillRow, shop_id, payload.get("id"), "bill")
    bill_number = f"DM-{settings_row.next_bill_number}"

    subtotal = _round_money(sum(float(i["lineTotal"]) for i in items_input))
    total_cost = _round_money(sum(float(i["unitCost"]) * float(i["quantity"]) for i in items_input))
    safe_discount = min(subtotal, max(0.0, _round_money(float(payload.get("discount", 0)))))
    total = _round_money(subtotal - safe_discount)
    safe_paid = min(total, max(0.0, _round_money(float(payload.get("amountPaid", 0)))))
    credit_amount = _round_money(max(0.0, total - safe_paid))

    norm_phone = normalize_phone(payload.get("customerPhone"))
    existing = _find_customer_match(
        session,
        shop_id,
        customer_id=payload.get("customerId"),
        name=payload.get("customerName"),
        phone=norm_phone,
    )

    created_customer: CustomerRow | None = None
    customer_status = "walk_in"
    resolved_customer_id: str | None = None
    resolved_customer_name = "Walk-in Customer"

    if existing is not None:
        resolved_customer_id = existing.id
        resolved_customer_name = existing.name
        customer_status = "matched"
    elif not is_walk_in_name(payload.get("customerName")):
        created_customer = CustomerRow(
            id=_uid("cust"),
            shop_id=shop_id,
            name=str(payload["customerName"]).strip(),
            phone=norm_phone,
            preferred_language=str(payload.get("language") or "en"),
            credit_limit=3000.0,
            notes=f"Auto-registered from bill {bill_number}",
            created_at=now,
            updated_at=now,
        )
        session.add(created_customer)
        session.flush()
        resolved_customer_id = created_customer.id
        resolved_customer_name = created_customer.name
        customer_status = "created"

    bill_row = BillRow(
        id=bill_id,
        shop_id=shop_id,
        bill_number=bill_number,
        customer_id=resolved_customer_id,
        customer_name=resolved_customer_name,
        discount=safe_discount,
        subtotal=subtotal,
        total=total,
        total_cost=total_cost,
        total_profit=_round_money(total - total_cost),
        amount_paid=safe_paid,
        credit_amount=credit_amount,
        payment_mode=str(payload.get("paymentMode") or "cash"),
        source=str(payload.get("source") or "manual"),
        raw_command=payload.get("rawCommand"),
        language=str(payload.get("language") or "en"),
        created_at=now,
    )
    session.add(bill_row)

    for idx, item in enumerate(items_input):
        pid = str(item.get("productId") or "").strip() or None
        product = _get_owned(session, ProductRow, shop_id, pid) if pid else None
        qty = float(item["quantity"])
        if product is not None:
            product.stock = _round_money(max(0.0, product.stock - qty))
            product.units_sold_30d = _round_money(product.units_sold_30d + qty)
            product.updated_at = now

        session.add(
            BillItemRow(
                id=f"{bill_id}-item-{idx + 1}",
                shop_id=shop_id,
                bill_id=bill_id,
                product_id=product.id if product else None,
                product_name=str(item["productName"]),
                unit=str(item.get("unit") or "piece"),
                quantity=qty,
                unit_cost=float(item["unitCost"]),
                unit_price=float(item["unitPrice"]),
                line_total=float(item["lineTotal"]),
                line_profit=float(item["lineProfit"]),
            )
        )

    ledger_row: LedgerEntryRow | None = None
    if resolved_customer_id and credit_amount > 0:
        ledger_row = LedgerEntryRow(
            id=_uid("led"),
            shop_id=shop_id,
            customer_id=resolved_customer_id,
            entry_type="credit",
            amount=credit_amount,
            bill_id=bill_id,
            note=f"Credit from bill {bill_number}",
            created_at=now,
        )
        session.add(ledger_row)

    settings_row.next_bill_number += 1
    settings_row.updated_at = now

    session.commit()
    session.refresh(bill_row)
    return {
        "bill": serialize_bill(bill_row),
        "customerStatus": customer_status,
        "customer": serialize_customer(created_customer) if created_customer else (
            serialize_customer(existing) if existing else None
        ),
        "ledgerEntry": serialize_ledger_entry(ledger_row) if ledger_row else None,
        "nextBillNumber": settings_row.next_bill_number,
    }


# ---------- Atomic Ledger & Payment Audit Records ----------


def record_ledger_entry_atomic(session: Session, shop_id: str, payload: dict[str, Any]) -> dict[str, Any]:
    """Record a shop-scoped credit or payment entry atomically. Rejects foreign customer_ids."""
    shop_id = _require_shop_id(shop_id)
    amount = _round_money(float(payload.get("amount", 0)))
    if amount <= 0:
        raise ValueError("Amount must be greater than zero.")

    customer = _get_owned(session, CustomerRow, shop_id, str(payload["customerId"]))
    if customer is None:
        raise KeyError("Customer not found.")

    requested_id = str(payload.get("id") or "").strip()
    existing_owned = _get_owned(session, LedgerEntryRow, shop_id, requested_id) if requested_id else None
    if existing_owned is not None:
        return {
            "entry": serialize_ledger_entry(existing_owned),
            "duplicate": True,
            "remainingBalance": compute_customer_balance(session, shop_id, customer.id),
        }

    entry_id = _shop_scoped_id(session, LedgerEntryRow, shop_id, requested_id, "led")
    entry_type = str(payload["entryType"])
    if entry_type not in ("credit", "payment"):
        raise ValueError("entryType must be 'credit' or 'payment'.")

    bill_id = payload.get("billId")
    safe_bill_id = bill_id if (bill_id and _get_owned(session, BillRow, shop_id, bill_id)) else None

    previous_balance = compute_customer_balance(session, shop_id, customer.id)
    now = str(payload.get("createdAt") or _now_iso())
    note = str(payload.get("note") or "").strip() or (
        "Payment received" if entry_type == "payment" else "Manual credit added"
    )
    payment_mode = payload.get("paymentMode") if entry_type == "payment" else None

    ledger_row = LedgerEntryRow(
        id=entry_id,
        shop_id=shop_id,
        customer_id=customer.id,
        entry_type=entry_type,
        amount=amount,
        payment_mode=payment_mode,
        bill_id=safe_bill_id,
        note=note,
        created_at=now,
    )
    session.add(ledger_row)

    payment_row: PaymentRow | None = None
    remaining_balance = previous_balance
    if entry_type == "payment":
        diff = _round_money(previous_balance - amount)
        remaining_balance = diff if diff > 0 else 0.0
        if previous_balance > 0 and remaining_balance > 0:
            kind = "partial"
        elif diff < 0:
            kind = "overpayment"
        else:
            kind = "full"

        payment_row = PaymentRow(
            id=_uid("pay"),
            shop_id=shop_id,
            ledger_entry_id=entry_id,
            customer_id=customer.id,
            bill_id=safe_bill_id,
            amount=amount,
            payment_mode=payment_mode,
            previous_balance=previous_balance,
            remaining_balance=remaining_balance,
            settlement_kind=kind,
            note=note,
            created_at=now,
        )
        session.add(payment_row)
    else:
        remaining_balance = _round_money(previous_balance + amount)

    session.commit()
    session.refresh(ledger_row)
    return {
        "entry": serialize_ledger_entry(ledger_row),
        "duplicate": False,
        "previousBalance": previous_balance,
        "remainingBalance": remaining_balance,
        "settlementKind": payment_row.settlement_kind if payment_row else None,
        "paymentId": payment_row.id if payment_row else None,
    }


# ---------- Offers & WhatsApp Tracking Logs ----------


def save_offers(
    session: Session,
    shop_id: str,
    offers: list[dict[str, Any]],
    language: str = "en",
) -> list[dict[str, Any]]:
    shop_id = _require_shop_id(shop_id)
    now = _now_iso()
    saved: list[dict[str, Any]] = []
    for raw in offers:
        oid = _shop_scoped_id(session, OfferRow, shop_id, raw.get("id"), "offer")
        row = _get_owned(session, OfferRow, shop_id, oid)
        if row is None:
            row = OfferRow(id=oid, shop_id=shop_id, created_at=str(raw.get("createdAt") or now))
            session.add(row)
        row.title = str(raw.get("title") or "Smart Offer")
        row.type = str(raw.get("type") or "combo")
        row.items = list(raw.get("items") or [])
        row.original_total = float(raw.get("originalTotal", 0))
        row.offer_price = float(raw.get("offerPrice", 0))
        row.discount_amount = float(raw.get("discountAmount", 0))
        row.discount_pct = float(raw.get("discountPct", 0))
        row.unit_cost_total = float(raw.get("unitCostTotal", 0))
        row.estimated_profit = float(raw.get("estimatedProfit", 0))
        row.profit_margin_pct = float(raw.get("profitMarginPct", 0))
        row.reasoning = str(raw.get("reasoning") or "")
        row.target_audience = str(raw.get("targetAudience") or "")
        row.promo_message = str(raw.get("promoMessage") or "")
        row.target_customer_ids = list(raw.get("targetCustomerIds") or [])
        row.target_customer_names = list(raw.get("targetCustomerNames") or [])
        row.validity_days = raw.get("validityDays")
        row.valid_until = raw.get("validUntil")
        row.estimated_business_benefit = raw.get("estimatedBusinessBenefit")
        row.profit_safety_status = raw.get("profitSafetyStatus")
        row.stock_available = bool(raw.get("stockAvailable", True))
        row.max_bundles_in_stock = raw.get("maxBundlesInStock")
        row.safety_notes = list(raw.get("safetyNotes") or [])
        row.language = str(raw.get("language") or language)
        row.reviewed = bool(raw.get("reviewed", row.reviewed or False))
        session.flush()
        saved.append(serialize_offer(row))
    session.commit()
    return saved


def set_offer_reviewed(session: Session, shop_id: str, offer_id: str, reviewed: bool) -> dict[str, Any] | None:
    shop_id = _require_shop_id(shop_id)
    row = _get_owned(session, OfferRow, shop_id, offer_id)
    if row is None:
        return None
    row.reviewed = bool(reviewed)
    session.commit()
    session.refresh(row)
    return serialize_offer(row)


def upsert_offer_send_log(session: Session, shop_id: str, log: dict[str, Any]) -> dict[str, Any]:
    shop_id = _require_shop_id(shop_id)
    status = str(log.get("status") or "")
    if status not in ("prepared", "whatsapp_opened"):
        raise ValueError("Status must be 'prepared' or 'whatsapp_opened'.")

    requested_id = str(log["id"])
    existing_any = session.get(OfferSendLogRow, requested_id)
    if existing_any is not None and existing_any.shop_id != shop_id:
        raise KeyError("Offer log not found.")
    row = existing_any

    cid = str(log.get("customerId") or "").strip() or None
    if cid and _get_owned(session, CustomerRow, shop_id, cid) is None:
        cid = None

    if row is None:
        row = OfferSendLogRow(
            id=requested_id,
            shop_id=shop_id,
            offer_id=str(log["offerId"]),
            offer_title=str(log["offerTitle"]),
            customer_id=cid,
            customer_name=str(log["customerName"]),
            phone=normalize_phone(log.get("phone")),
            language=str(log.get("language") or "en"),
            message=str(log["message"]),
            status=status,
            prepared_at=str(log.get("preparedAt") or _now_iso()),
            opened_at=log.get("openedAt"),
        )
        session.add(row)
    else:
        row.message = str(log["message"])
        row.status = status
        if log.get("openedAt"):
            row.opened_at = str(log["openedAt"])
    session.commit()
    session.refresh(row)
    return serialize_offer_send_log(row)


# ---------- Safe, Insert-Only Shop-Scoped Migration from localStorage ----------


def migrate_snapshot(session: Session, shop_id: str, snapshot: dict[str, Any]) -> dict[str, Any]:
    """Safely insert localStorage records into shop_id WITHOUT overwriting or deleting any existing rows."""
    shop_id = _require_shop_id(shop_id)
    now = _now_iso()
    inserted = {
        "settings": 0,
        "customers": 0,
        "products": 0,
        "bills": 0,
        "billItems": 0,
        "ledger": 0,
        "payments": 0,
        "offers": 0,
        "offerSendLogs": 0,
    }
    skipped = {k: 0 for k in inserted}

    # 1. Settings (insert only if shop has no settings row yet; otherwise only advance next_bill_number upward)
    settings_in = snapshot.get("settings")
    if isinstance(settings_in, dict):
        existing_settings = session.execute(
            select(ShopSettingsRow).where(ShopSettingsRow.shop_id == shop_id)
        ).scalar_one_or_none()
        if existing_settings is None:
            session.add(
                ShopSettingsRow(
                    id=f"{shop_id}:default",
                    shop_id=shop_id,
                    shop_name=str(settings_in.get("shopName") or "My Kirana Shop"),
                    owner_name=str(settings_in.get("ownerName") or "Shopkeeper"),
                    phone=str(settings_in.get("phone") or ""),
                    address=str(settings_in.get("address") or ""),
                    upi_id=str(settings_in.get("upiId") or ""),
                    default_language=str(settings_in.get("defaultLanguage") or "en"),
                    voice_language=str(settings_in.get("voiceLanguage") or "en-IN"),
                    voice_feedback_enabled=bool(settings_in.get("voiceFeedbackEnabled", True)),
                    next_bill_number=max(1, int(snapshot.get("nextBillNumber") or 1001)),
                    updated_at=now,
                )
            )
            inserted["settings"] = 1
        else:
            skipped["settings"] = 1
            incoming_seq = int(snapshot.get("nextBillNumber") or 1001)
            if incoming_seq > existing_settings.next_bill_number:
                existing_settings.next_bill_number = incoming_seq

    session.flush()

    # 2. Customers (skip existing ID or duplicate non-empty phone WITHIN shop_id)
    customer_id_map: dict[str, str] = {}
    for c in snapshot.get("customers") or []:
        raw_cid = str(c["id"])
        norm_phone = normalize_phone(c.get("phone"))
        existing_owned = _get_owned(session, CustomerRow, shop_id, raw_cid)
        if existing_owned is not None:
            customer_id_map[raw_cid] = existing_owned.id
            skipped["customers"] += 1
            continue
        if norm_phone:
            dup = session.execute(
                select(CustomerRow).where(
                    CustomerRow.shop_id == shop_id,
                    CustomerRow.phone == norm_phone,
                )
            ).scalar_one_or_none()
            if dup is not None:
                customer_id_map[raw_cid] = dup.id
                skipped["customers"] += 1
                continue
        cid = _shop_scoped_id(session, CustomerRow, shop_id, raw_cid, "cust")
        if session.get(CustomerRow, cid) is not None and _get_owned(session, CustomerRow, shop_id, cid) is not None:
            customer_id_map[raw_cid] = cid
            skipped["customers"] += 1
            continue
        session.add(
            CustomerRow(
                id=cid,
                shop_id=shop_id,
                name=str(c["name"]).strip(),
                phone=norm_phone,
                preferred_language=str(c.get("preferredLanguage") or "en"),
                address=str(c.get("address") or "").strip() or None,
                credit_limit=max(0.0, float(c.get("creditLimit", 3000))),
                notes=str(c.get("notes") or "").strip() or None,
                created_at=str(c.get("createdAt") or now),
                updated_at=now,
            )
        )
        customer_id_map[raw_cid] = cid
        inserted["customers"] += 1

    session.flush()

    # 3. Products (insert only, collision-safe across shops)
    product_id_map: dict[str, str] = {}
    for p in snapshot.get("products") or []:
        raw_pid = str(p["id"])
        if _get_owned(session, ProductRow, shop_id, raw_pid) is not None:
            product_id_map[raw_pid] = raw_pid
            skipped["products"] += 1
            continue
        pid = _shop_scoped_id(session, ProductRow, shop_id, raw_pid, "prod")
        if _get_owned(session, ProductRow, shop_id, pid) is not None:
            product_id_map[raw_pid] = pid
            skipped["products"] += 1
            continue
        session.add(
            ProductRow(
                id=pid,
                shop_id=shop_id,
                name=str(p["name"]).strip(),
                aliases=list(p.get("aliases") or []),
                category=str(p.get("category") or "General"),
                unit=str(p.get("unit") or "piece"),
                cost_price=max(0.0, float(p["costPrice"])),
                selling_price=max(0.0, float(p["sellingPrice"])),
                stock=max(0.0, float(p["stock"])),
                low_stock_threshold=max(0.0, float(p.get("lowStockThreshold", 5))),
                units_sold_30d=max(0.0, float(p.get("unitsSold30d", 0))),
                updated_at=now,
            )
        )
        product_id_map[raw_pid] = pid
        inserted["products"] += 1

    session.flush()

    # 4. Bills & Bill Items (skip existing ID or existing bill_number WITHIN shop_id)
    bill_id_map: dict[str, str] = {}
    for b in snapshot.get("bills") or []:
        raw_bid = str(b["id"])
        bnum = str(b["billNumber"])
        if (
            _get_owned(session, BillRow, shop_id, raw_bid) is not None
            or session.execute(
                select(BillRow).where(
                    BillRow.shop_id == shop_id,
                    BillRow.bill_number == bnum,
                )
            ).scalar_one_or_none()
            is not None
        ):
            bill_id_map[raw_bid] = raw_bid
            skipped["bills"] += 1
            continue
        bid = _shop_scoped_id(session, BillRow, shop_id, raw_bid, "bill")
        raw_cid = b.get("customerId")
        mapped_cid = customer_id_map.get(str(raw_cid)) if raw_cid else None
        if mapped_cid and _get_owned(session, CustomerRow, shop_id, mapped_cid) is None:
            mapped_cid = None

        session.add(
            BillRow(
                id=bid,
                shop_id=shop_id,
                bill_number=bnum,
                customer_id=mapped_cid,
                customer_name=str(b.get("customerName") or "Walk-in Customer"),
                discount=max(0.0, float(b.get("discount", 0))),
                subtotal=max(0.0, float(b.get("subtotal", 0))),
                total=max(0.0, float(b.get("total", 0))),
                total_cost=max(0.0, float(b.get("totalCost", 0))),
                total_profit=float(b.get("totalProfit", 0)),
                amount_paid=max(0.0, float(b.get("amountPaid", 0))),
                credit_amount=max(0.0, float(b.get("creditAmount", 0))),
                payment_mode=str(b.get("paymentMode") or "cash"),
                source=str(b.get("source") or "manual"),
                raw_command=b.get("rawCommand"),
                language=str(b.get("language") or "en"),
                created_at=str(b.get("createdAt") or now),
            )
        )
        bill_id_map[raw_bid] = bid
        inserted["bills"] += 1

        for idx, item in enumerate(b.get("items") or []):
            qty = float(item.get("quantity", 0))
            if qty <= 0:
                continue
            raw_item_pid = str(item.get("productId") or "").strip() or None
            item_pid = product_id_map.get(raw_item_pid, raw_item_pid) if raw_item_pid else None
            if item_pid and _get_owned(session, ProductRow, shop_id, item_pid) is None:
                item_pid = None
            session.add(
                BillItemRow(
                    id=f"{bid}-item-{idx + 1}",
                    shop_id=shop_id,
                    bill_id=bid,
                    product_id=item_pid,
                    product_name=str(item.get("productName") or "Item"),
                    unit=str(item.get("unit") or "piece"),
                    quantity=qty,
                    unit_cost=max(0.0, float(item.get("unitCost", 0))),
                    unit_price=max(0.0, float(item.get("unitPrice", 0))),
                    line_total=max(0.0, float(item.get("lineTotal", 0))),
                    line_profit=float(item.get("lineProfit", 0)),
                )
            )
            inserted["billItems"] += 1

    session.flush()

    # 5. Ledger Entries & linked Payments (insert only, strictly shop-scoped)
    for l in snapshot.get("ledger") or []:
        raw_lid = str(l["id"])
        if _get_owned(session, LedgerEntryRow, shop_id, raw_lid) is not None:
            skipped["ledger"] += 1
            continue
        lid = _shop_scoped_id(session, LedgerEntryRow, shop_id, raw_lid, "led")
        if _get_owned(session, LedgerEntryRow, shop_id, lid) is not None:
            skipped["ledger"] += 1
            continue
        raw_cid = str(l["customerId"])
        mapped_cid = customer_id_map.get(raw_cid, raw_cid)
        if _get_owned(session, CustomerRow, shop_id, mapped_cid) is None:
            skipped["ledger"] += 1
            continue
        amt = float(l.get("amount", 0))
        if amt <= 0:
            skipped["ledger"] += 1
            continue
        entry_type = str(l["type"])
        if entry_type not in ("credit", "payment"):
            skipped["ledger"] += 1
            continue
        raw_bid = l.get("billId")
        mapped_bid = bill_id_map.get(str(raw_bid), str(raw_bid)) if raw_bid else None
        if mapped_bid and _get_owned(session, BillRow, shop_id, mapped_bid) is None:
            mapped_bid = None

        session.add(
            LedgerEntryRow(
                id=lid,
                shop_id=shop_id,
                customer_id=mapped_cid,
                entry_type=entry_type,
                amount=amt,
                payment_mode=l.get("paymentMode") if entry_type == "payment" else None,
                bill_id=mapped_bid,
                note=str(l.get("note") or ""),
                created_at=str(l.get("createdAt") or now),
            )
        )
        inserted["ledger"] += 1

        if entry_type == "payment":
            session.add(
                PaymentRow(
                    id=f"pay-{lid}",
                    shop_id=shop_id,
                    ledger_entry_id=lid,
                    customer_id=mapped_cid,
                    bill_id=mapped_bid,
                    amount=amt,
                    payment_mode=l.get("paymentMode"),
                    previous_balance=0.0,
                    remaining_balance=0.0,
                    settlement_kind="partial",
                    note=str(l.get("note") or "Migrated payment"),
                    created_at=str(l.get("createdAt") or now),
                )
            )
            inserted["payments"] += 1

    # 6. Offer Send Logs (insert only, enforce allowed statuses)
    for o in snapshot.get("offerSendLogs") or []:
        raw_oid = str(o["id"])
        status = str(o.get("status") or "")
        if status not in ("prepared", "whatsapp_opened") or _get_owned(session, OfferSendLogRow, shop_id, raw_oid) is not None:
            skipped["offerSendLogs"] += 1
            continue
        oid = _shop_scoped_id(session, OfferSendLogRow, shop_id, raw_oid, "offerlog")
        raw_cid = o.get("customerId")
        mapped_cid = customer_id_map.get(str(raw_cid)) if raw_cid else None
        if mapped_cid and _get_owned(session, CustomerRow, shop_id, mapped_cid) is None:
            mapped_cid = None

        session.add(
            OfferSendLogRow(
                id=oid,
                shop_id=shop_id,
                offer_id=str(o["offerId"]),
                offer_title=str(o["offerTitle"]),
                customer_id=mapped_cid,
                customer_name=str(o["customerName"]),
                phone=normalize_phone(o.get("phone")),
                language=str(o.get("language") or "en"),
                message=str(o["message"]),
                status=status,
                prepared_at=str(o.get("preparedAt") or now),
                opened_at=o.get("openedAt"),
            )
        )
        inserted["offerSendLogs"] += 1

    # 7. Saved Offers (insert only)
    for offer in snapshot.get("savedOffers") or []:
        raw_oid = str(offer.get("id") or "")
        if not raw_oid or _get_owned(session, OfferRow, shop_id, raw_oid) is not None:
            skipped["offers"] += 1
            continue
        oid = _shop_scoped_id(session, OfferRow, shop_id, raw_oid, "offer")
        session.add(
            OfferRow(
                id=oid,
                shop_id=shop_id,
                title=str(offer.get("title") or "Smart Offer"),
                type=str(offer.get("type") or "combo"),
                items=list(offer.get("items") or []),
                original_total=float(offer.get("originalTotal", 0)),
                offer_price=float(offer.get("offerPrice", 0)),
                discount_amount=float(offer.get("discountAmount", 0)),
                discount_pct=float(offer.get("discountPct", 0)),
                unit_cost_total=float(offer.get("unitCostTotal", 0)),
                estimated_profit=float(offer.get("estimatedProfit", 0)),
                profit_margin_pct=float(offer.get("profitMarginPct", 0)),
                reasoning=str(offer.get("reasoning") or ""),
                target_audience=str(offer.get("targetAudience") or ""),
                promo_message=str(offer.get("promoMessage") or ""),
                target_customer_ids=list(offer.get("targetCustomerIds") or []),
                target_customer_names=list(offer.get("targetCustomerNames") or []),
                validity_days=offer.get("validityDays"),
                valid_until=offer.get("validUntil"),
                estimated_business_benefit=offer.get("estimatedBusinessBenefit"),
                profit_safety_status=offer.get("profitSafetyStatus"),
                stock_available=bool(offer.get("stockAvailable", True)),
                max_bundles_in_stock=offer.get("maxBundlesInStock"),
                safety_notes=list(offer.get("safetyNotes") or []),
                language=str(offer.get("language") or "en"),
                reviewed=bool(offer.get("reviewed", False)),
                created_at=str(offer.get("createdAt") or now),
            )
        )
        inserted["offers"] += 1

    session.commit()
    return {
        "inserted": inserted,
        "skipped": skipped,
        "counts": get_table_counts(session, shop_id),
    }
