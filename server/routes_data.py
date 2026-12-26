"""FastAPI router for multi-shop isolated Supabase PostgreSQL persistence (/api/db/*).

Security & reliability:
- Every data route requires a verified Supabase Auth Bearer JWT via `get_current_shop`.
- `shop_id` is NEVER accepted from request bodies, query params, or headers.
- `/api/db/status` stays public (health check only — exposes zero credentials or tenant data).
- Never exposes DATABASE_URL or database credentials.
- /api/db/migrate is strictly INSERT-ONLY within the authenticated shop.
"""

from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.exc import IntegrityError, OperationalError, SQLAlchemyError
from sqlalchemy.orm import Session

try:
    import db as db_mod
    import repository as repo
    from auth import AuthUser, get_current_shop
except ImportError:
    from server import db as db_mod  # type: ignore[no-redef]
    from server import repository as repo  # type: ignore[no-redef]
    from server.auth import AuthUser, get_current_shop  # type: ignore[no-redef]

router = APIRouter(prefix="/api/db", tags=["database"])

LangCode = Literal["en", "hi", "te"]
VoiceLangCode = Literal["en-IN", "hi-IN", "te-IN"]
PaymentMode = Literal["cash", "upi", "credit", "split"]


def _db_session():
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
        yield session
    except HTTPException:
        session.rollback()
        raise
    except OperationalError as exc:
        session.rollback()
        raise HTTPException(
            status_code=503,
            detail={
                "code": "DB_UNAVAILABLE",
                "message": "Database is temporarily unavailable. Local data remains safe.",
            },
        ) from exc
    except SQLAlchemyError as exc:
        session.rollback()
        raise HTTPException(
            status_code=500,
            detail={
                "code": "DB_ERROR",
                "message": "A database error occurred while saving records.",
            },
        ) from exc
    finally:
        session.close()


# ---------- Pydantic Schemas (never accept shop_id from clients) ----------


class SettingsPatchSchema(BaseModel):
    shopName: str | None = None
    ownerName: str | None = None
    phone: str | None = None
    address: str | None = None
    upiId: str | None = None
    defaultLanguage: LangCode | None = None
    voiceLanguage: VoiceLangCode | None = None
    voiceFeedbackEnabled: bool | None = None


class ProductSchema(BaseModel):
    id: str | None = None
    name: str = Field(min_length=1, max_length=200)
    aliases: list[str] = Field(default_factory=list)
    category: str = "General"
    unit: str = "piece"
    costPrice: float = Field(ge=0)
    sellingPrice: float = Field(ge=0)
    stock: float = Field(ge=0)
    lowStockThreshold: float = Field(default=5, ge=0)
    unitsSold30d: float = Field(default=0, ge=0)


class CustomerSchema(BaseModel):
    id: str | None = None
    name: str = Field(min_length=1, max_length=200)
    phone: str = ""
    preferredLanguage: LangCode = "en"
    address: str | None = ""
    creditLimit: float = Field(default=3000, ge=0)
    notes: str | None = ""
    createdAt: str | None = None


class BillItemSchema(BaseModel):
    productId: str = ""
    productName: str = Field(min_length=1)
    unit: str = "piece"
    quantity: float = Field(gt=0)
    unitCost: float = Field(ge=0)
    unitPrice: float = Field(ge=0)
    lineTotal: float = Field(ge=0)
    lineProfit: float


class CreateBillSchema(BaseModel):
    id: str | None = None
    customerId: str | None = None
    customerName: str = ""
    customerPhone: str = ""
    items: list[BillItemSchema] = Field(min_length=1)
    discount: float = Field(default=0, ge=0)
    amountPaid: float = Field(default=0, ge=0)
    paymentMode: PaymentMode = "cash"
    source: Literal["voice", "ai_text", "manual"] = "manual"
    rawCommand: str | None = None
    language: LangCode = "en"


class LedgerEntrySchema(BaseModel):
    id: str | None = None
    customerId: str = Field(min_length=1)
    entryType: Literal["credit", "payment"]
    amount: float = Field(gt=0)
    paymentMode: Literal["cash", "upi", "bank"] | None = None
    billId: str | None = None
    note: str = ""
    createdAt: str | None = None


class OfferReviewSchema(BaseModel):
    reviewed: bool


class SaveOffersSchema(BaseModel):
    language: LangCode = "en"
    offers: list[dict[str, Any]] = Field(default_factory=list)


class OfferSendLogSchema(BaseModel):
    id: str = Field(min_length=1)
    offerId: str = Field(min_length=1)
    offerTitle: str = Field(min_length=1)
    customerId: str = ""
    customerName: str = Field(min_length=1)
    phone: str = ""
    language: LangCode = "en"
    message: str = Field(min_length=1)
    status: Literal["prepared", "whatsapp_opened"]
    preparedAt: str | None = None
    openedAt: str | None = None


class MigrateSnapshotSchema(BaseModel):
    settings: dict[str, Any] | None = None
    nextBillNumber: int = 1001
    products: list[dict[str, Any]] = Field(default_factory=list)
    customers: list[dict[str, Any]] = Field(default_factory=list)
    bills: list[dict[str, Any]] = Field(default_factory=list)
    ledger: list[dict[str, Any]] = Field(default_factory=list)
    offerSendLogs: list[dict[str, Any]] = Field(default_factory=list)
    savedOffers: list[dict[str, Any]] = Field(default_factory=list)


# ---------- Routes ----------


@router.get("/status")
def db_status() -> dict[str, Any]:
    return db_mod.check_db_status()


@router.get("/state")
def get_state(
    current_shop: AuthUser = Depends(get_current_shop),
    session: Session = Depends(_db_session),
) -> dict[str, Any]:
    return repo.get_full_state(session, current_shop.shop_id)


@router.put("/settings")
def put_settings(
    req: SettingsPatchSchema,
    current_shop: AuthUser = Depends(get_current_shop),
    session: Session = Depends(_db_session),
) -> dict[str, Any]:
    return repo.update_settings(session, current_shop.shop_id, req.model_dump(exclude_none=True))


@router.post("/products")
def create_product(
    req: ProductSchema,
    current_shop: AuthUser = Depends(get_current_shop),
    session: Session = Depends(_db_session),
) -> dict[str, Any]:
    return repo.upsert_product(session, current_shop.shop_id, req.model_dump(), is_update=False)


@router.put("/products/{product_id}")
def update_product(
    product_id: str,
    req: ProductSchema,
    current_shop: AuthUser = Depends(get_current_shop),
    session: Session = Depends(_db_session),
) -> dict[str, Any]:
    data = req.model_dump()
    data["id"] = product_id
    try:
        return repo.upsert_product(session, current_shop.shop_id, data, is_update=True)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail={"message": str(exc)}) from exc


@router.delete("/products/{product_id}")
def remove_product(
    product_id: str,
    current_shop: AuthUser = Depends(get_current_shop),
    session: Session = Depends(_db_session),
) -> dict[str, Any]:
    deleted = repo.delete_product(session, current_shop.shop_id, product_id)
    if not deleted:
        raise HTTPException(status_code=404, detail={"message": "Product not found."})
    return {"deleted": True, "id": product_id}


@router.post("/customers")
def create_customer(
    req: CustomerSchema,
    current_shop: AuthUser = Depends(get_current_shop),
    session: Session = Depends(_db_session),
) -> dict[str, Any]:
    try:
        customer, created = repo.create_customer(session, current_shop.shop_id, req.model_dump())
        return {"customer": customer, "created": created}
    except IntegrityError as exc:
        session.rollback()
        raise HTTPException(
            status_code=409,
            detail={"code": "DUPLICATE_CUSTOMER", "message": "A customer with this phone already exists."},
        ) from exc


@router.put("/customers/{customer_id}")
def update_customer(
    customer_id: str,
    req: CustomerSchema,
    current_shop: AuthUser = Depends(get_current_shop),
    session: Session = Depends(_db_session),
) -> dict[str, Any]:
    try:
        return repo.update_customer(session, current_shop.shop_id, customer_id, req.model_dump())
    except KeyError as exc:
        raise HTTPException(status_code=404, detail={"message": str(exc)}) from exc
    except (ValueError, IntegrityError) as exc:
        session.rollback()
        raise HTTPException(
            status_code=409,
            detail={"code": "DUPLICATE_CUSTOMER", "message": str(exc)},
        ) from exc


@router.delete("/customers/{customer_id}")
def remove_customer(
    customer_id: str,
    current_shop: AuthUser = Depends(get_current_shop),
    session: Session = Depends(_db_session),
) -> dict[str, Any]:
    deleted = repo.delete_customer(session, current_shop.shop_id, customer_id)
    if not deleted:
        raise HTTPException(status_code=404, detail={"message": "Customer not found."})
    return {"deleted": True, "id": customer_id}


@router.post("/bills")
def create_bill(
    req: CreateBillSchema,
    current_shop: AuthUser = Depends(get_current_shop),
    session: Session = Depends(_db_session),
) -> dict[str, Any]:
    try:
        return repo.create_bill_atomic(session, current_shop.shop_id, req.model_dump())
    except ValueError as exc:
        raise HTTPException(status_code=400, detail={"message": str(exc)}) from exc


@router.post("/ledger")
def record_ledger(
    req: LedgerEntrySchema,
    current_shop: AuthUser = Depends(get_current_shop),
    session: Session = Depends(_db_session),
) -> dict[str, Any]:
    try:
        return repo.record_ledger_entry_atomic(session, current_shop.shop_id, req.model_dump())
    except KeyError as exc:
        raise HTTPException(status_code=404, detail={"message": str(exc)}) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail={"message": str(exc)}) from exc


@router.post("/offers")
def save_generated_offers(
    req: SaveOffersSchema,
    current_shop: AuthUser = Depends(get_current_shop),
    session: Session = Depends(_db_session),
) -> dict[str, Any]:
    saved = repo.save_offers(session, current_shop.shop_id, req.offers, req.language)
    return {"offers": saved}


@router.patch("/offers/{offer_id}/review")
def review_offer(
    offer_id: str,
    req: OfferReviewSchema,
    current_shop: AuthUser = Depends(get_current_shop),
    session: Session = Depends(_db_session),
) -> dict[str, Any]:
    updated = repo.set_offer_reviewed(session, current_shop.shop_id, offer_id, req.reviewed)
    if updated is None:
        raise HTTPException(status_code=404, detail={"message": "Offer not found."})
    return updated


@router.put("/offer-logs/{log_id}")
def upsert_offer_log(
    log_id: str,
    req: OfferSendLogSchema,
    current_shop: AuthUser = Depends(get_current_shop),
    session: Session = Depends(_db_session),
) -> dict[str, Any]:
    data = req.model_dump()
    data["id"] = log_id
    try:
        return repo.upsert_offer_send_log(session, current_shop.shop_id, data)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail={"message": str(exc)}) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail={"message": str(exc)}) from exc


@router.post("/migrate")
def migrate_local_data(
    req: MigrateSnapshotSchema,
    current_shop: AuthUser = Depends(get_current_shop),
    session: Session = Depends(_db_session),
) -> dict[str, Any]:
    return repo.migrate_snapshot(session, current_shop.shop_id, req.model_dump())
