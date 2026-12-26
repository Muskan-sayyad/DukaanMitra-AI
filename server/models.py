"""SQLAlchemy 2.0 ORM models for DukaanMitra AI (10 multi-shop isolated tables).

Tables:
0. shops             - shop account owned by a single Supabase Auth user (owner_user_id UNIQUE)
1. shop_settings     - one row per shop (UNIQUE shop_id) & shop-scoped nextBillNumber
2. customers         - customer profiles (partial unique index on (shop_id, phone) when phone <> '')
3. products          - inventory items scoped to shop_id
4. bills             - bill headers with UNIQUE (shop_id, bill_number)
5. bill_items        - bill line items scoped to shop_id
6. ledger_entries    - SINGLE SOURCE OF TRUTH for customer balances (credit / payment), scoped to shop_id
7. payments          - 1-to-1 receipt audit metadata linked to payment ledger_entries, scoped to shop_id
8. offers            - persisted AI/smart promotional offers & review status, scoped to shop_id
9. offer_send_logs   - WhatsApp offer tracking strictly limited to prepared | whatsapp_opened, scoped to shop_id
"""

from __future__ import annotations

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Float,
    ForeignKey,
    Index,
    Integer,
    JSON,
    String,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

try:
    from db import Base
except ImportError:
    from server.db import Base  # type: ignore[no-redef]


class ShopRow(Base):
    __tablename__ = "shops"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    owner_user_id: Mapped[str] = mapped_column(String(64), nullable=False, unique=True, index=True)
    shop_name: Mapped[str] = mapped_column(String(200), nullable=False, default="My Kirana Shop")
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)
    updated_at: Mapped[str] = mapped_column(String(64), nullable=False)


class ShopSettingsRow(Base):
    __tablename__ = "shop_settings"
    __table_args__ = (
        UniqueConstraint("shop_id", name="uq_shop_settings_shop_id"),
        CheckConstraint("next_bill_number >= 1", name="ck_shop_settings_bill_seq"),
    )

    id: Mapped[str] = mapped_column(String(96), primary_key=True)
    shop_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("shops.id", ondelete="CASCADE"), nullable=False, index=True
    )
    shop_name: Mapped[str] = mapped_column(String(200), nullable=False)
    owner_name: Mapped[str] = mapped_column(String(160), nullable=False)
    phone: Mapped[str] = mapped_column(String(32), nullable=False, default="")
    address: Mapped[str] = mapped_column(Text, nullable=False, default="")
    upi_id: Mapped[str] = mapped_column(String(160), nullable=False, default="")
    default_language: Mapped[str] = mapped_column(String(8), nullable=False, default="en")
    voice_language: Mapped[str] = mapped_column(String(16), nullable=False, default="en-IN")
    voice_feedback_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    next_bill_number: Mapped[int] = mapped_column(Integer, nullable=False, default=1001)
    updated_at: Mapped[str] = mapped_column(String(64), nullable=False)


class CustomerRow(Base):
    __tablename__ = "customers"
    __table_args__ = (
        Index(
            "uq_customers_shop_nonempty_phone",
            "shop_id",
            "phone",
            unique=True,
            postgresql_where=text("phone <> ''"),
            sqlite_where=text("phone <> ''"),
        ),
        CheckConstraint("credit_limit >= 0", name="ck_customers_credit_limit"),
    )

    id: Mapped[str] = mapped_column(String(160), primary_key=True)
    shop_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("shops.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    phone: Mapped[str] = mapped_column(String(20), nullable=False, default="")
    preferred_language: Mapped[str] = mapped_column(String(8), nullable=False, default="en")
    address: Mapped[str | None] = mapped_column(Text, nullable=True)
    credit_limit: Mapped[float] = mapped_column(Float, nullable=False, default=3000.0)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)
    updated_at: Mapped[str] = mapped_column(String(64), nullable=False)


class ProductRow(Base):
    __tablename__ = "products"
    __table_args__ = (
        CheckConstraint("cost_price >= 0", name="ck_products_cost_nonneg"),
        CheckConstraint("selling_price >= 0", name="ck_products_sell_nonneg"),
        CheckConstraint("stock >= 0", name="ck_products_stock_nonneg"),
    )

    id: Mapped[str] = mapped_column(String(160), primary_key=True)
    shop_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("shops.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    aliases: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    category: Mapped[str] = mapped_column(String(120), nullable=False, default="General")
    unit: Mapped[str] = mapped_column(String(32), nullable=False, default="piece")
    cost_price: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    selling_price: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    stock: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    low_stock_threshold: Mapped[float] = mapped_column(Float, nullable=False, default=5.0)
    units_sold_30d: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    updated_at: Mapped[str] = mapped_column(String(64), nullable=False)


class BillRow(Base):
    __tablename__ = "bills"
    __table_args__ = (
        UniqueConstraint("shop_id", "bill_number", name="uq_bills_shop_bill_number"),
        CheckConstraint("total >= 0", name="ck_bills_total_nonneg"),
        CheckConstraint("amount_paid >= 0", name="ck_bills_paid_nonneg"),
        CheckConstraint("credit_amount >= 0", name="ck_bills_credit_nonneg"),
    )

    id: Mapped[str] = mapped_column(String(160), primary_key=True)
    shop_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("shops.id", ondelete="CASCADE"), nullable=False, index=True
    )
    bill_number: Mapped[str] = mapped_column(String(64), nullable=False)
    customer_id: Mapped[str | None] = mapped_column(
        String(160), ForeignKey("customers.id", ondelete="SET NULL"), nullable=True
    )
    customer_name: Mapped[str] = mapped_column(String(200), nullable=False)
    discount: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    subtotal: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    total: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    total_cost: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    total_profit: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    amount_paid: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    credit_amount: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    payment_mode: Mapped[str] = mapped_column(String(24), nullable=False, default="cash")
    source: Mapped[str] = mapped_column(String(24), nullable=False, default="manual")
    raw_command: Mapped[str | None] = mapped_column(Text, nullable=True)
    language: Mapped[str] = mapped_column(String(8), nullable=False, default="en")
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)

    items: Mapped[list["BillItemRow"]] = relationship(
        back_populates="bill", cascade="all, delete-orphan"
    )


class BillItemRow(Base):
    __tablename__ = "bill_items"
    __table_args__ = (
        CheckConstraint("quantity > 0", name="ck_bill_items_qty_pos"),
    )

    id: Mapped[str] = mapped_column(String(200), primary_key=True)
    shop_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("shops.id", ondelete="CASCADE"), nullable=False, index=True
    )
    bill_id: Mapped[str] = mapped_column(
        String(160), ForeignKey("bills.id", ondelete="CASCADE"), nullable=False, index=True
    )
    product_id: Mapped[str | None] = mapped_column(
        String(160), ForeignKey("products.id", ondelete="SET NULL"), nullable=True
    )
    product_name: Mapped[str] = mapped_column(String(200), nullable=False)
    unit: Mapped[str] = mapped_column(String(32), nullable=False, default="piece")
    quantity: Mapped[float] = mapped_column(Float, nullable=False)
    unit_cost: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    unit_price: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    line_total: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    line_profit: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)

    bill: Mapped[BillRow] = relationship(back_populates="items")


class LedgerEntryRow(Base):
    __tablename__ = "ledger_entries"
    __table_args__ = (
        CheckConstraint("entry_type IN ('credit', 'payment')", name="ck_ledger_entry_type"),
        CheckConstraint("amount > 0", name="ck_ledger_amount_pos"),
    )

    id: Mapped[str] = mapped_column(String(160), primary_key=True)
    shop_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("shops.id", ondelete="CASCADE"), nullable=False, index=True
    )
    customer_id: Mapped[str] = mapped_column(
        String(160), ForeignKey("customers.id", ondelete="CASCADE"), nullable=False, index=True
    )
    entry_type: Mapped[str] = mapped_column(String(16), nullable=False)
    amount: Mapped[float] = mapped_column(Float, nullable=False)
    payment_mode: Mapped[str | None] = mapped_column(String(24), nullable=True)
    bill_id: Mapped[str | None] = mapped_column(
        String(160), ForeignKey("bills.id", ondelete="SET NULL"), nullable=True
    )
    note: Mapped[str] = mapped_column(Text, nullable=False, default="")
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)


class PaymentRow(Base):
    """Audit receipt linked 1-to-1 with its ledger_entries row so balances are never double-counted."""

    __tablename__ = "payments"
    __table_args__ = (
        CheckConstraint("amount > 0", name="ck_payments_amount_pos"),
        CheckConstraint(
            "settlement_kind IN ('partial', 'full', 'overpayment')",
            name="ck_payments_settlement_kind",
        ),
    )

    id: Mapped[str] = mapped_column(String(160), primary_key=True)
    shop_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("shops.id", ondelete="CASCADE"), nullable=False, index=True
    )
    ledger_entry_id: Mapped[str] = mapped_column(
        String(160), ForeignKey("ledger_entries.id", ondelete="CASCADE"), nullable=False, unique=True
    )
    customer_id: Mapped[str] = mapped_column(
        String(160), ForeignKey("customers.id", ondelete="CASCADE"), nullable=False, index=True
    )
    bill_id: Mapped[str | None] = mapped_column(
        String(160), ForeignKey("bills.id", ondelete="SET NULL"), nullable=True
    )
    amount: Mapped[float] = mapped_column(Float, nullable=False)
    payment_mode: Mapped[str | None] = mapped_column(String(24), nullable=True)
    previous_balance: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    remaining_balance: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    settlement_kind: Mapped[str] = mapped_column(String(24), nullable=False, default="partial")
    note: Mapped[str] = mapped_column(Text, nullable=False, default="")
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)


class OfferRow(Base):
    """Saved smart promotional offers with profit-safety metadata and review state."""

    __tablename__ = "offers"

    id: Mapped[str] = mapped_column(String(160), primary_key=True)
    shop_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("shops.id", ondelete="CASCADE"), nullable=False, index=True
    )
    title: Mapped[str] = mapped_column(String(240), nullable=False)
    type: Mapped[str] = mapped_column(String(48), nullable=False, default="combo")
    items: Mapped[list[dict]] = mapped_column(JSON, nullable=False, default=list)
    original_total: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    offer_price: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    discount_amount: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    discount_pct: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    unit_cost_total: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    estimated_profit: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    profit_margin_pct: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    reasoning: Mapped[str] = mapped_column(Text, nullable=False, default="")
    target_audience: Mapped[str] = mapped_column(Text, nullable=False, default="")
    promo_message: Mapped[str] = mapped_column(Text, nullable=False, default="")
    target_customer_ids: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    target_customer_names: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    validity_days: Mapped[int | None] = mapped_column(Integer, nullable=True)
    valid_until: Mapped[str | None] = mapped_column(String(32), nullable=True)
    estimated_business_benefit: Mapped[str | None] = mapped_column(Text, nullable=True)
    profit_safety_status: Mapped[str | None] = mapped_column(String(32), nullable=True)
    stock_available: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    max_bundles_in_stock: Mapped[int | None] = mapped_column(Integer, nullable=True)
    safety_notes: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    language: Mapped[str] = mapped_column(String(8), nullable=False, default="en")
    reviewed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)


class OfferSendLogRow(Base):
    """WhatsApp offer click-to-chat tracking — never stores unverified delivered/read statuses."""

    __tablename__ = "offer_send_logs"
    __table_args__ = (
        CheckConstraint(
            "status IN ('prepared', 'whatsapp_opened')",
            name="ck_offer_send_logs_status",
        ),
    )

    id: Mapped[str] = mapped_column(String(160), primary_key=True)
    shop_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("shops.id", ondelete="CASCADE"), nullable=False, index=True
    )
    offer_id: Mapped[str] = mapped_column(String(160), nullable=False, index=True)
    offer_title: Mapped[str] = mapped_column(String(240), nullable=False)
    customer_id: Mapped[str | None] = mapped_column(
        String(160), ForeignKey("customers.id", ondelete="SET NULL"), nullable=True
    )
    customer_name: Mapped[str] = mapped_column(String(200), nullable=False)
    phone: Mapped[str] = mapped_column(String(20), nullable=False, default="")
    language: Mapped[str] = mapped_column(String(8), nullable=False, default="en")
    message: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="prepared")
    prepared_at: Mapped[str] = mapped_column(String(64), nullable=False)
    opened_at: Mapped[str | None] = mapped_column(String(64), nullable=True)
