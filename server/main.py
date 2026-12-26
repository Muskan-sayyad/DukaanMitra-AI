"""DukaanMitra AI — Local FastAPI Backend Proxy for Google Gemini.

Why this server exists:
Keeping the GEMINI_API_KEY in this Python backend (never inside React/browser code)
prevents anyone viewing the webpage from stealing your API key.
"""

from __future__ import annotations

import base64
import json
import logging
import os
import re
from collections import OrderedDict
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Literal

import httpx
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from pydantic import BaseModel, Field

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env")

DEFAULT_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite").strip() or "gemini-3.5-flash-lite"
GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models"

allowed_origins_raw = os.getenv(
    "ALLOWED_ORIGINS",
    "http://localhost:5173,http://127.0.0.1:5173",
)
ALLOWED_ORIGINS = [o.strip() for o in allowed_origins_raw.split(",") if o.strip()]

try:
    import db as db_mod
    import repository as repo_mod
    import routes_data
    from auth import AuthUser, get_current_shop, require_auth_claims
except ImportError:
    from server import db as db_mod  # type: ignore[no-redef]
    from server import repository as repo_mod  # type: ignore[no-redef]
    from server import routes_data  # type: ignore[no-redef]
    from server.auth import AuthUser, get_current_shop, require_auth_claims  # type: ignore[no-redef]


@asynccontextmanager
async def lifespan(_app: FastAPI):
    # Idempotently create missing tables when DATABASE_URL is configured.
    # Never fail startup so Gemini/Sarvam routes stay healthy even if DB is temporarily unreachable.
    try:
        db_mod.init_db()
    except Exception as exc:
        logging.getLogger("dukaanmitra.db").error(
            "Startup DB initialization failed [%s]: %s",
            type(exc).__name__,
            db_mod.sanitize_db_error(exc),
        )
    yield


app = FastAPI(
    title="DukaanMitra AI Backend Proxy",
    description="Secure FastAPI backend connecting DukaanMitra AI to Google Gemini, Sarvam AI TTS, and Supabase PostgreSQL.",
    version="1.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)

app.include_router(routes_data.router)


def get_api_key() -> str:
    """Read GEMINI_API_KEY fresh so users don't even have to guess why it's missing."""
    # Re-read .env safely in case the user added it while the server was stopped or restarted.
    load_dotenv(BASE_DIR / ".env", override=False)
    key = os.getenv("GEMINI_API_KEY", "").strip()
    if not key or key == "your_gemini_api_key_here":
        return ""
    return key


def get_model_name() -> str:
    return (os.getenv("GEMINI_MODEL", DEFAULT_MODEL).strip() or "gemini-3.5-flash-lite")


def extract_json_object(text: str) -> dict[str, Any]:
    """Extract JSON cleanly even if a model wraps it in markdown code fences."""
    cleaned = text.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned)
        cleaned = re.sub(r"\s*```$", "", cleaned)
    try:
        parsed = json.loads(cleaned)
        if isinstance(parsed, dict):
            return parsed
    except json.JSONDecodeError:
        pass
    match = re.search(r"\{.*\}", cleaned, re.DOTALL)
    if match:
        parsed = json.loads(match.group(0))
        if isinstance(parsed, dict):
            return parsed
    raise ValueError("AI response was not valid JSON.")


async def call_gemini_json(
    *,
    system_instruction: str,
    user_prompt: str,
    response_schema: dict[str, Any] | None = None,
    temperature: float = 0.2,
) -> dict[str, Any]:
    """Call Google Gemini generateContent REST API and return parsed JSON."""
    api_key = get_api_key()
    if not api_key:
        raise HTTPException(
            status_code=503,
            detail={
                "code": "AI_NOT_CONFIGURED",
                "message": (
                    "GEMINI_API_KEY is not configured on the backend server. "
                    "Copy server/.env.example to server/.env, add your Gemini API key, "
                    "and restart the FastAPI server."
                ),
            },
        )

    model = get_model_name()
    url = f"{GEMINI_API_BASE}/{model}:generateContent"

    generation_config: dict[str, Any] = {
        "temperature": temperature,
        "responseMimeType": "application/json",
    }
    if response_schema:
        generation_config["responseSchema"] = response_schema

    payload: dict[str, Any] = {
        "system_instruction": {"parts": [{"text": system_instruction}]},
        "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
        "generationConfig": generation_config,
    }

    try:
        async with httpx.AsyncClient(timeout=45.0) as client:
            response = await client.post(
                url,
                headers={
                    "Content-Type": "application/json",
                    "x-goog-api-key": api_key,
                },
                json=payload,
            )
    except httpx.TimeoutException as exc:
        raise HTTPException(
            status_code=504,
            detail={"code": "AI_TIMEOUT", "message": "Gemini API timed out. Please try again."},
        ) from exc
    except httpx.RequestError as exc:
        raise HTTPException(
            status_code=502,
            detail={
                "code": "AI_NETWORK_ERROR",
                "message": f"Could not reach Gemini API: {exc}",
            },
        ) from exc

    if response.status_code >= 400:
        try:
            err_body = response.json()
            err_msg = err_body.get("error", {}).get("message", response.text[:300])
        except Exception:
            err_msg = response.text[:300]
        raise HTTPException(
            status_code=502,
            detail={
                "code": "AI_UPSTREAM_ERROR",
                "message": f"Gemini API returned HTTP {response.status_code}: {err_msg}",
            },
        )

    data = response.json()
    candidates = data.get("candidates", [])
    if not candidates:
        raise HTTPException(
            status_code=502,
            detail={"code": "AI_EMPTY", "message": "Gemini returned no candidates."},
        )

    parts = candidates[0].get("content", {}).get("parts", [])
    text = "".join(p.get("text", "") for p in parts if isinstance(p, dict))
    if not text.strip():
        raise HTTPException(
            status_code=502,
            detail={"code": "AI_EMPTY", "message": "Gemini returned an empty response."},
        )

    try:
        return extract_json_object(text)
    except ValueError as exc:
        raise HTTPException(
            status_code=502,
            detail={
                "code": "AI_BAD_JSON",
                "message": f"Failed to parse AI structured output: {exc}",
            },
        ) from exc


# ---------- Pydantic Request Models ----------

LangCode = Literal["en", "hi", "te"]


class ProductInput(BaseModel):
    id: str
    name: str
    aliases: list[str] = Field(default_factory=list)
    category: str = ""
    unit: str = "piece"
    costPrice: float = Field(ge=0)
    sellingPrice: float = Field(ge=0)
    stock: float = Field(ge=0)
    lowStockThreshold: float = Field(default=5, ge=0)
    unitsSold30d: float = Field(default=0, ge=0)


class CustomerInput(BaseModel):
    id: str
    name: str
    phone: str = ""
    preferredLanguage: LangCode = "en"
    balance: float = 0.0


class ParseBillRequest(BaseModel):
    transcript: str = Field(min_length=1, max_length=2000)
    language: LangCode = "en"
    products: list[ProductInput] = Field(default_factory=list)
    customers: list[CustomerInput] = Field(default_factory=list)


class FrequentProductInput(BaseModel):
    productId: str = ""
    productName: str
    totalQty: float = Field(default=0, ge=0)
    purchaseCount: int = Field(default=0, ge=0)


class CustomerOfferSummaryInput(BaseModel):
    """Privacy-minimal customer summary — intentionally excludes phone, address, and notes."""
    id: str
    name: str
    preferredLanguage: LangCode = "en"
    outstandingBalance: float = Field(default=0.0, ge=0)
    overdueDays: int = Field(default=0, ge=0)
    totalSpending: float = Field(default=0.0, ge=0)
    purchaseCount: int = Field(default=0, ge=0)
    lastPurchaseDate: str | None = None
    frequentlyPurchasedProducts: list[FrequentProductInput] = Field(default_factory=list)
    hasPhone: bool = False


class SuggestOffersRequest(BaseModel):
    shopName: str = "My Kirana Shop"
    language: LangCode = "en"
    products: list[ProductInput] = Field(default_factory=list)
    customers: list[CustomerOfferSummaryInput] = Field(default_factory=list)
    topSellingProductNames: list[str] = Field(default_factory=list)
    slowMovingProductNames: list[str] = Field(default_factory=list)
    averageBillValue: float = 0.0


class ChatTurn(BaseModel):
    role: Literal["user", "assistant"]
    content: str


class AskShopRequest(BaseModel):
    question: str = Field(min_length=1, max_length=2000)
    language: LangCode = "en"
    shopContext: dict[str, Any] = Field(default_factory=dict)
    history: list[ChatTurn] = Field(default_factory=list)


class ReminderRequest(BaseModel):
    shopName: str = "DukaanMitra Kirana"
    upiId: str = ""
    customerName: str
    balance: float = Field(gt=0)
    overdueDays: int = 0
    recentItems: list[str] = Field(default_factory=list)
    language: LangCode = "en"
    tone: Literal["polite", "friendly", "firm"] = "polite"


# ---------- Language Helpers ----------

LANGUAGE_NAMES = {
    "en": "English (Indian retail style, simple and clear)",
    "hi": "Hindi (written in Devanagari script, natural everyday kirana tone)",
    "te": "Telugu (written in Telugu script, respectful everyday kirana tone)",
}

_TELUGU_SCRIPT_RE = re.compile(r"[\u0C00-\u0C7F]")
_DEVANAGARI_SCRIPT_RE = re.compile(r"[\u0900-\u097F]")
_LATIN_WORD_RE = re.compile(r"[a-zA-Z']+")

_EXPLICIT_LANG_PATTERNS: list[tuple[LangCode, re.Pattern[str]]] = [
    ("te", re.compile(r"\b(?:in\s+telugu|reply\s+in\s+telugu|telugu\s+lo|telugulo|telugu\s+please)\b|తెలుగులో", re.IGNORECASE)),
    ("hi", re.compile(r"\b(?:in\s+hindi|reply\s+in\s+hindi|hindi\s+mein|hindi\s+me|hindi\s+please)\b|हिन्दी\s*में|हिंदी\s*में", re.IGNORECASE)),
    ("en", re.compile(r"\b(?:in\s+english|reply\s+in\s+english|english\s+lo|english\s+mein|english\s+me|english\s+please)\b", re.IGNORECASE)),
]

# Unmistakable Romanized Telugu (Tenglish) & Hindi (Hinglish) markers
_TENGLISH_STRONG = {
    "entha", "enti", "evaru", "evari", "evariki", "evaridi", "evarki",
    "gariki", "undi", "unnayi", "unnadu", "unnaru", "biyyam", "pappu",
    "noone", "chakkera", "panchadara", "paalu", "neyyi", "pasupu",
    "sarukulu", "labham", "ammakalu", "chellinchali", "cheppu", "cheppandi",
    "ivvandi", "takkuva", "ekkuva", "mottam", "eeroju", "eroju", "vaaram",
    "naaku", "athani", "vasthuvulu", "kavali", "ayyindi", "chupinchu",
    "ledha", "leda", "mariyu", "kosam", "gurinchi", "eppudu", "ekkada",
    "enduku", "enthamandi", "karam", "uppu", "garu", "andi",
}
_TENGLISH_SUPPORT = {"naa", "mee", "aame", "nela", "oka", "rendu", "moodu", "naalugu", "aidu"}

_HINGLISH_STRONG = {
    "kitna", "kitne", "kitni", "kiska", "kiske", "kiski", "kisko",
    "kaun", "kya", "kyu", "kyun", "kab", "kahan", "kaise", "sabse",
    "zyada", "jyada", "bikri", "munafa", "udhaar", "udhar", "bakaya",
    "batao", "bataiye", "dikhao", "dikhayein", "chawal", "cheeni",
    "shakkar", "namak", "doodh", "haldi", "mirch", "gehu", "sabun",
    "aaj", "hafte", "mahine", "mahina", "kul", "mera", "meri", "mere",
    "hamara", "uska", "unki", "unke", "unka", "apna", "saman", "saaman",
    "samaan", "khareed", "paisa", "paise", "rupaye", "dijiye", "dena",
    "milega", "bacha", "bache", "bakiya", "khatam", "nahi",
}
_HINGLISH_SUPPORT = {"kam", "tel", "hai", "hain", "tha", "thi", "hoga", "hua", "hui", "aur", "wala", "wali", "wale", "mein", "bhi"}

_ENGLISH_STRONG = {
    "what", "what's", "who", "who's", "which", "when", "where", "why", "how",
    "show", "tell", "give", "list", "explain", "compare", "calculate", "please",
    "highest", "lowest", "pending", "balance", "credit", "overdue", "reorder",
    "average", "revenue", "customers", "customer", "items", "item", "products",
    "product", "should", "could", "would", "need", "needs", "owe", "owes",
    "today", "today's", "week", "month", "total", "margin", "margins", "number",
    "is", "are", "was", "were", "has", "have", "did", "does", "my", "the", "this", "that",
    "sales", "profit", "stock", "bill", "bills", "phone", "price", "prices",
}


def _detect_script_language(text: str) -> LangCode | None:
    te_count = len(_TELUGU_SCRIPT_RE.findall(text))
    hi_count = len(_DEVANAGARI_SCRIPT_RE.findall(text))
    if te_count > 0 or hi_count > 0:
        return "te" if te_count >= hi_count else "hi"
    return None


def detect_message_language(text: str) -> LangCode | None:
    """Detect Telugu, Hindi, or English (including mixed-language & romanized text).

    Returns None for very short/neutral follow-ups (e.g. 'Sales?', 'Raju?', '2?')
    so the caller preserves the active conversation language.
    """
    cleaned = text.strip()
    if not cleaned:
        return None

    # 1. Explicit language request always wins (e.g. "Tell me in Hindi: ...").
    for code, pattern in _EXPLICIT_LANG_PATTERNS:
        if pattern.search(cleaned):
            return code

    # 2. Native script detection handles pure & mixed-script inputs (e.g. "Raju balance ఎంత?").
    script_lang = _detect_script_language(cleaned)
    if script_lang is not None:
        return script_lang

    # 3. Score Romanized Telugu (Tenglish), Romanized Hindi (Hinglish), and English.
    words = [w.lower() for w in _LATIN_WORD_RE.findall(cleaned)]
    if not words:
        return None

    te_score = sum(2 if w in _TENGLISH_STRONG else 1 if w in _TENGLISH_SUPPORT else 0 for w in words)
    hi_score = sum(2 if w in _HINGLISH_STRONG else 1 if w in _HINGLISH_SUPPORT else 0 for w in words)
    en_score = sum(1 for w in words if w in _ENGLISH_STRONG)

    if te_score >= 2 and te_score > hi_score:
        return "te"
    if hi_score >= 2 and hi_score > te_score:
        return "hi"
    # Require >= 2 English marker words so a single noun follow-up like "Sales?" keeps prior language.
    if en_score >= 2:
        return "en"
    return None


def resolve_conversation_language(
    question: str,
    prior_history: list["ChatTurn"],
    fallback_lang: LangCode,
) -> LangCode:
    """Detect language from the current question, or inherit the ongoing conversation language."""
    detected = detect_message_language(question)
    if detected is not None:
        return detected

    # Look back through user turns first, then assistant script, to preserve conversation language.
    for turn in reversed(prior_history):
        if turn.role == "user":
            prev_lang = detect_message_language(turn.content)
            if prev_lang is not None:
                return prev_lang
    for turn in reversed(prior_history):
        if turn.role == "assistant":
            script_lang = _detect_script_language(turn.content)
            if script_lang is not None:
                return script_lang

    return fallback_lang


def build_language_instruction(lang: LangCode) -> str:
    if lang == "te":
        return (
            "CRITICAL LANGUAGE RULE: Respond in natural, conversational Telugu using Telugu script (తెలుగు లిపి). "
            "Write the entire response — including 'answer', 'highlights', and 'followUps' — in Telugu script. "
            "Do NOT translate the response into English or reply in English. "
            "Even if the user mixed English words (like 'profit', 'stock', 'pending balance', 'phone'), "
            "explain everything in natural Telugu script while keeping exact ₹ amounts, numbers, "
            "product names, and customer names accurate."
        )
    if lang == "hi":
        return (
            "CRITICAL LANGUAGE RULE: Respond in natural, conversational Hindi using Devanagari script (देवनागरी लिपि). "
            "Write the entire response — including 'answer', 'highlights', and 'followUps' — in Hindi Devanagari script. "
            "Do NOT translate the response into English or reply in English. "
            "Even if the user mixed English words (like 'profit', 'stock', 'pending balance', 'phone'), "
            "explain everything in natural Hindi Devanagari script while keeping exact ₹ amounts, numbers, "
            "product names, and customer names accurate."
        )
    return (
        "CRITICAL LANGUAGE RULE: Respond in clear, natural English (Indian retail style). "
        "Write 'answer', 'highlights', and 'followUps' in English while keeping exact ₹ amounts, "
        "numbers, product names, and customer names accurate."
    )

# Leading greetings in English, Hindi (Devanagari), and Telugu that should be stripped
# only on follow-up responses so the model never repeats a greeting mid-conversation.
_LEADING_GREETING_RE = re.compile(
    r"^\s*(?:"
    r"namaste|namaskar(?:am)?|hello|hi+|hey|welcome|"
    r"good\s+(?:morning|afternoon|evening)|"
    r"नमस्ते|नमस्कार|हेलो|हैलो|हाय|प्रणाम|"
    r"నమస్కారం|నమస్తే|హలో|హాయ్|వందనాలు"
    r")"
    r"(?:\s+(?:ji|garu|andi|sir|ma'am|madam|bhai|bhaiya|जी|గారు|అండి))?"
    r"\s*[!,.\u0964:\-–—\n]+\s*",
    re.IGNORECASE,
)


def strip_leading_greeting(text: str) -> str:
    """Remove accidental leading greetings from follow-up AI responses."""
    cleaned = text.strip()
    for _ in range(2):
        match = _LEADING_GREETING_RE.match(cleaned)
        if not match:
            break
        remainder = cleaned[match.end():].lstrip()
        if not remainder:
            # Never erase the entire answer if it somehow contained only a greeting.
            return cleaned
        cleaned = remainder
    if cleaned and "a" <= cleaned[0] <= "z":
        cleaned = cleaned[0].upper() + cleaned[1:]
    return cleaned


def compute_safe_offers(
    raw_offers: list[dict[str, Any]],
    products_by_id: dict[str, ProductInput],
    customers_by_id: dict[str, CustomerOfferSummaryInput] | None = None,
) -> list[dict[str, Any]]:
    """Verify every AI-suggested offer deterministically for profit, stock, and customer IDs."""
    verified: list[dict[str, Any]] = []
    valid_customers = customers_by_id or {}

    for idx, offer in enumerate(raw_offers[:6]):
        items_out = []
        original_total = 0.0
        cost_total = 0.0
        stock_ok = True
        max_bundles: int | None = None
        safety_notes: list[str] = []

        for item in offer.get("items", []):
            pid = str(item.get("productId", ""))
            qty = float(item.get("quantity", 1) or 1)
            if qty <= 0:
                continue
            product = products_by_id.get(pid)
            if not product:
                continue
            if product.stock <= 0 or qty > product.stock:
                stock_ok = False
                break
            bundles_for_item = int(product.stock // qty)
            max_bundles = (
                bundles_for_item
                if max_bundles is None
                else min(max_bundles, bundles_for_item)
            )
            original_total += product.sellingPrice * qty
            cost_total += product.costPrice * qty
            items_out.append(
                {
                    "productId": product.id,
                    "productName": product.name,
                    "quantity": qty,
                    "unit": product.unit,
                    "sellingPrice": product.sellingPrice,
                    "costPrice": product.costPrice,
                }
            )

        if not stock_ok or not items_out or original_total <= 0:
            continue

        raw_price = float(offer.get("offerPrice", original_total) or original_total)
        # Enforce guardrail: offer price must stay <= original total and yield at least 4% above cost.
        min_safe_price = round(cost_total * 1.04, 0)
        safe_price = min(raw_price, original_total)
        price_adjusted = False
        if safe_price < min_safe_price:
            safe_price = min(original_total, min_safe_price)
            price_adjusted = True
            safety_notes.append(
                f"Offer price adjusted up to Rs. {safe_price:.0f} to protect minimum profit margin."
            )

        if raw_price > original_total:
            safety_notes.append("Offer price capped at regular selling total.")

        estimated_profit = round(safe_price - cost_total, 2)
        if estimated_profit <= 0:
            continue

        discount_amount = round(original_total - safe_price, 2)
        discount_pct = round((discount_amount / original_total) * 100, 1) if original_total > 0 else 0.0
        profit_margin_pct = round((estimated_profit / safe_price) * 100, 1) if safe_price > 0 else 0.0

        # Deterministically validate customer IDs against real shop records.
        target_customer_ids: list[str] = []
        target_customer_names: list[str] = []
        for raw_cid in offer.get("targetCustomerIds", []) or []:
            cid = str(raw_cid).strip()
            if cid in valid_customers and cid not in target_customer_ids:
                target_customer_ids.append(cid)
                target_customer_names.append(valid_customers[cid].name)

        # Validity window clamped to 1..30 days (default 7).
        try:
            validity_days = int(offer.get("validityDays", 7) or 7)
        except (TypeError, ValueError):
            validity_days = 7
        validity_days = max(1, min(30, validity_days))
        valid_until = (datetime.now(timezone.utc) + timedelta(days=validity_days)).date().isoformat()

        # Reliable deterministic business benefit estimate.
        if max_bundles is not None and max_bundles > 0:
            sample_bundles = min(max_bundles, 5)
            benefit_total = round(estimated_profit * sample_bundles, 0)
            benefit_text = (
                f"Estimated Rs. {benefit_total:.0f} profit per {sample_bundles} bundle(s) sold "
                f"(up to {max_bundles} available in stock)."
            )
        else:
            benefit_text = f"Estimated Rs. {estimated_profit:.0f} profit per bundle sold."

        if offer.get("type") == "payment_recovery" and target_customer_ids:
            recoverable = round(
                sum(valid_customers[cid].outstandingBalance for cid in target_customer_ids), 0
            )
            if recoverable > 0:
                benefit_text = f"Helps recover Rs. {recoverable:.0f} in pending balance while earning Rs. {estimated_profit:.0f}/bundle."

        verified.append(
            {
                "id": f"offer-{idx + 1}",
                "title": str(offer.get("title", "Smart Combo Offer")).strip(),
                "type": str(offer.get("type", "combo")).strip(),
                "items": items_out,
                "originalTotal": round(original_total, 2),
                "offerPrice": round(safe_price, 2),
                "discountAmount": discount_amount,
                "discountPct": discount_pct,
                "unitCostTotal": round(cost_total, 2),
                "estimatedProfit": estimated_profit,
                "profitMarginPct": profit_margin_pct,
                "reasoning": str(offer.get("reasoning", "")).strip(),
                "targetAudience": str(offer.get("targetAudience", "Regular shop customers")).strip(),
                "promoMessage": str(offer.get("promoMessage", "")).strip(),
                "targetCustomerIds": target_customer_ids,
                "targetCustomerNames": target_customer_names,
                "validityDays": validity_days,
                "validUntil": valid_until,
                "estimatedBusinessBenefit": benefit_text,
                "profitSafetyStatus": "price_adjusted" if price_adjusted else "verified_safe",
                "stockAvailable": True,
                "maxBundlesInStock": max_bundles,
                "safetyNotes": safety_notes,
            }
        )
    return verified


# ---------- Endpoints ----------


async def probe_gemini_reachable(api_key: str, model: str) -> tuple[bool, str]:
    """Perform a lightweight metadata GET (zero generation tokens) to verify Gemini reachability."""
    url = f"{GEMINI_API_BASE}/{model}"
    try:
        async with httpx.AsyncClient(timeout=4.0) as client:
            response = await client.get(url, headers={"x-goog-api-key": api_key})
    except httpx.TimeoutException:
        return False, "Gemini API timed out."
    except httpx.RequestError:
        return False, "Cannot reach Gemini API from backend."

    if response.status_code >= 400:
        return False, f"Gemini API returned HTTP {response.status_code}."
    return True, "Gemini API is reachable."


@app.get("/api/health")
async def health() -> dict[str, Any]:
    api_key = get_api_key()
    model = get_model_name()
    ai_configured = bool(api_key)

    if not ai_configured:
        return {
            "status": "ok",
            "provider": "gemini",
            "model": model,
            "aiConfigured": False,
            "geminiReachable": False,
            "aiAvailable": False,
            "statusMessage": "Gemini API key is not configured on the backend server.",
        }

    gemini_reachable, message = await probe_gemini_reachable(api_key, model)
    return {
        "status": "ok",
        "provider": "gemini",
        "model": model,
        "aiConfigured": True,
        "geminiReachable": gemini_reachable,
        "aiAvailable": gemini_reachable,
        "statusMessage": message,
    }


_INDIAN_PHONE_RE = re.compile(r"(?:\+?91[\s-]?)?\b[6-9]\d{4}[\s-]?\d{5}\b")


def validate_ai_customer_match(
    transcript: str,
    spoken_name: str,
    matched_cid: str,
    customers: list[CustomerInput],
) -> tuple[str, str]:
    """Deterministically validate Gemini's customer match — never allow partial/fuzzy hijacking.

    Rules:
    1. If a 10-digit phone number appears in the transcript, match ONLY by exact normalized phone.
       Never fall through to name matching if that phone is not registered.
    2. Otherwise, accept matched_cid ONLY when exact normalized full names match and are unambiguous.
    3. Never overwrite spoken_name with a different customer's name (e.g. 'Harish' -> 'Hari').
    """
    clean_spoken = spoken_name.strip()
    phone_match = _INDIAN_PHONE_RE.search(transcript or "")
    if phone_match:
        norm_phone = repo_mod.normalize_phone(phone_match.group(0))
        if norm_phone:
            by_phone = [c for c in customers if repo_mod.normalize_phone(c.phone) == norm_phone]
            if len(by_phone) == 1:
                return by_phone[0].id, by_phone[0].name
            return "", clean_spoken

    customers_by_id = {c.id: c for c in customers}
    norm_spoken = repo_mod.normalize_name(clean_spoken)

    if matched_cid in customers_by_id:
        cand = customers_by_id[matched_cid]
        norm_cand = repo_mod.normalize_name(cand.name)
        exact_matches = [c for c in customers if repo_mod.normalize_name(c.name) == norm_cand]
        if norm_spoken and norm_spoken == norm_cand and len(exact_matches) == 1:
            return cand.id, cand.name
        # Fuzzy/partial mismatch (e.g. 'Harish' vs 'Hari') or ambiguous duplicate name — preserve spoken name.
        return "", clean_spoken

    if clean_spoken and not repo_mod.is_walk_in_name(clean_spoken) and norm_spoken:
        exact_matches = [c for c in customers if repo_mod.normalize_name(c.name) == norm_spoken]
        if len(exact_matches) == 1:
            return exact_matches[0].id, exact_matches[0].name

    return "", clean_spoken


@app.get("/api/auth/me")
def auth_me(current_shop: AuthUser = Depends(get_current_shop)) -> dict[str, Any]:
    return {
        "userId": current_shop.user_id,
        "email": current_shop.email,
        "shopId": current_shop.shop_id,
        "shopName": current_shop.shop_name,
    }


@app.post("/api/ai/parse-bill")
async def parse_bill(
    req: ParseBillRequest,
    _claims: dict[str, Any] = Depends(require_auth_claims),
) -> dict[str, Any]:
    catalog_summary = [
        {
            "id": p.id,
            "name": p.name,
            "aliases": p.aliases,
            "unit": p.unit,
            "sellingPrice": p.sellingPrice,
            "costPrice": p.costPrice,
            "stock": p.stock,
        }
        for p in req.products
    ]
    customers_summary = [
        {"id": c.id, "name": c.name, "phone": c.phone, "balance": c.balance}
        for c in req.customers
    ]

    system_instruction = (
        "You are DukaanMitra AI, an expert multilingual Indian kirana shop billing parser. "
        "You understand Telugu (script & transliteration), Hindi (Devanagari & Hinglish), "
        "and English (including mixed code-switching like 'Raju gariki 2 kilo chawal udhaar').\n"
        "Convert the shopkeeper's spoken/typed billing command into structured JSON strictly using "
        "ONLY product IDs and customer IDs from the provided catalog/list when they match.\n"
        "Rules:\n"
        "- Handle Indian quantity words: ardha/aadha/half = 0.5, paav/quarter = 0.25, "
        "oka/ek/one = 1, rendu/do/two = 2, moodu/teen/three = 3, etc.\n"
        "- If spoken unit is grams (e.g. 500g) and catalog unit is 'kg', convert quantity to 0.5.\n"
        "- If spoken unit is ml (e.g. 500ml) and catalog unit is 'L', convert quantity to 0.5.\n"
        "- Detect paymentMode: 'credit' if words like udhaar/udhar/khata/baaki/baki/credit/ఖాతా/అప్పు/బాకీ appear; "
        "'upi' if PhonePe/GPay/Paytm/UPI/online; 'cash' if cash/nagad/డబ్బులు; 'split' if partial cash + credit.\n"
        "- Customer matching MUST be exact — NEVER fuzzy or partial:\n"
        "  * Set matchedCustomerId ONLY on an exact normalized 10-digit phone match OR an exact full-name match (ignoring honorifics like Sri/Mr/Ji/Garu).\n"
        "  * NEVER match similar or prefix names such as 'Hari' to 'Harish' or 'Ravi' to 'Ravinder'.\n"
        "  * When the customer is new, uncertain, or ambiguous, set matchedCustomerId to '' and preserve the exact spoken customerName verbatim.\n"
        "- If an item is not found in the catalog, still include it with productId '' and add a warning.\n"
        "- Always respond with accurate numeric quantities. Never invent product IDs."
    )

    user_prompt = (
        f"UI Language hint: {LANGUAGE_NAMES[req.language]}\n"
        f"Voice/Text command: {req.transcript}\n\n"
        f"PRODUCT CATALOG:\n{json.dumps(catalog_summary, ensure_ascii=False)}\n\n"
        f"EXISTING CUSTOMERS:\n{json.dumps(customers_summary, ensure_ascii=False)}"
    )

    schema = {
        "type": "OBJECT",
        "properties": {
            "customerName": {"type": "STRING"},
            "matchedCustomerId": {"type": "STRING"},
            "paymentMode": {"type": "STRING", "enum": ["cash", "upi", "credit", "split"]},
            "amountPaid": {"type": "NUMBER"},
            "summary": {"type": "STRING"},
            "warnings": {"type": "ARRAY", "items": {"type": "STRING"}},
            "items": {
                "type": "ARRAY",
                "items": {
                    "type": "OBJECT",
                    "properties": {
                        "productId": {"type": "STRING"},
                        "spokenName": {"type": "STRING"},
                        "quantity": {"type": "NUMBER"},
                        "confidence": {"type": "STRING", "enum": ["high", "medium", "low"]},
                        "note": {"type": "STRING"},
                    },
                    "required": ["productId", "spokenName", "quantity", "confidence"],
                },
            },
        },
        "required": ["customerName", "matchedCustomerId", "paymentMode", "items", "warnings", "summary"],
    }

    result = await call_gemini_json(
        system_instruction=system_instruction,
        user_prompt=user_prompt,
        response_schema=schema,
        temperature=0.1,
    )

    # Enrich matched products and customers with authoritative server-verified catalog prices.
    products_by_id = {p.id: p for p in req.products}

    matched_cid, customer_name = validate_ai_customer_match(
        transcript=req.transcript,
        spoken_name=str(result.get("customerName", "") or "").strip(),
        matched_cid=str(result.get("matchedCustomerId", "") or "").strip(),
        customers=req.customers,
    )

    normalized_items = []
    warnings = [str(w) for w in result.get("warnings", []) if str(w).strip()]
    for item in result.get("items", []):
        pid = str(item.get("productId", "") or "").strip()
        qty = float(item.get("quantity", 0) or 0)
        if qty <= 0:
            continue
        product = products_by_id.get(pid)
        if product:
            if qty > product.stock:
                warnings.append(
                    f"{product.name}: requested {qty} {product.unit}, only {product.stock} {product.unit} in stock."
                )
            normalized_items.append(
                {
                    "productId": product.id,
                    "productName": product.name,
                    "spokenName": str(item.get("spokenName", product.name)),
                    "quantity": round(qty, 3),
                    "unit": product.unit,
                    "unitPrice": product.sellingPrice,
                    "unitCost": product.costPrice,
                    "confidence": item.get("confidence", "medium"),
                    "note": str(item.get("note", "")),
                    "matched": True,
                }
            )
        else:
            spoken = str(item.get("spokenName", "Unknown item"))
            warnings.append(f"Could not match '{spoken}' to an inventory item. Please select it manually.")
            normalized_items.append(
                {
                    "productId": "",
                    "productName": spoken,
                    "spokenName": spoken,
                    "quantity": round(qty, 3),
                    "unit": "piece",
                    "unitPrice": 0,
                    "unitCost": 0,
                    "confidence": "low",
                    "note": str(item.get("note", "Unmatched item")),
                    "matched": False,
                }
            )

    return {
        "customerName": customer_name,
        "matchedCustomerId": matched_cid,
        "paymentMode": result.get("paymentMode", "cash"),
        "amountPaid": float(result.get("amountPaid", 0) or 0),
        "summary": str(result.get("summary", "")),
        "warnings": list(dict.fromkeys(warnings)),
        "items": normalized_items,
    }


@app.post("/api/ai/suggest-offers")
async def suggest_offers(
    req: SuggestOffersRequest,
    _claims: dict[str, Any] = Depends(require_auth_claims),
) -> dict[str, Any]:
    if not req.products:
        raise HTTPException(status_code=400, detail={"message": "Add products to inventory first."})

    products_by_id = {p.id: p for p in req.products}
    customers_by_id = {c.id: c for c in req.customers}
    enriched_catalog = []
    for p in req.products:
        margin_rs = round(p.sellingPrice - p.costPrice, 2)
        margin_pct = round((margin_rs / p.sellingPrice) * 100, 1) if p.sellingPrice > 0 else 0.0
        enriched_catalog.append(
            {
                "id": p.id,
                "name": p.name,
                "category": p.category,
                "unit": p.unit,
                "costPrice": p.costPrice,
                "sellingPrice": p.sellingPrice,
                "marginRs": margin_rs,
                "marginPct": margin_pct,
                "stock": p.stock,
                "unitsSold30d": p.unitsSold30d,
            }
        )

    customer_summaries = [
        {
            "id": c.id,
            "name": c.name,
            "preferredLanguage": c.preferredLanguage,
            "outstandingBalance": c.outstandingBalance,
            "overdueDays": c.overdueDays,
            "totalSpending": c.totalSpending,
            "purchaseCount": c.purchaseCount,
            "lastPurchaseDate": c.lastPurchaseDate,
            "frequentlyPurchasedProducts": [
                {
                    "productName": fp.productName,
                    "totalQty": fp.totalQty,
                    "purchaseCount": fp.purchaseCount,
                }
                for fp in c.frequentlyPurchasedProducts[:4]
            ],
        }
        for c in req.customers
    ]

    system_instruction = (
        "You are a retail merchandising strategist for small Indian kirana shops. "
        "Design up to 6 practical, profitable promotional offers covering these categories where data supports them:\n"
        "- payment_recovery: gentle bundle/incentive for customers with pending balances\n"
        "- loyalty: reward top-spending or frequent repeat customers\n"
        "- personalized: based on a customer's frequently purchased items\n"
        "- slow_moving: pair slow-moving stock with fast sellers to clear inventory\n"
        "- festival: seasonal/weekend family essentials basket\n"
        "- repeat_purchase: encourage customers to buy staples again soon\n\n"
        "STRICT RULES:\n"
        "- Use ONLY provided product IDs with quantity <= available stock (never suggest out-of-stock items).\n"
        "- Use ONLY provided customer IDs in targetCustomerIds (leave empty [] for shop-wide segments).\n"
        "- Every offer MUST keep offerPrice safely above sum(costPrice * quantity) with healthy profit.\n"
        "- Include validityDays between 2 and 14.\n"
        "- Write title, reasoning, targetAudience, and promoMessage in "
        f"{LANGUAGE_NAMES[req.language]}."
    )

    user_prompt = (
        f"Shop name: {req.shopName}\n"
        f"Average bill value: Rs. {req.averageBillValue:.2f}\n"
        f"Top selling products: {', '.join(req.topSellingProductNames) or 'N/A'}\n"
        f"Slow moving products: {', '.join(req.slowMovingProductNames) or 'N/A'}\n\n"
        f"INVENTORY WITH REAL COST, STOCK & MARGIN:\n{json.dumps(enriched_catalog, ensure_ascii=False)}\n\n"
        f"PRIVACY-MINIMAL CUSTOMER SUMMARIES:\n{json.dumps(customer_summaries, ensure_ascii=False)}"
    )

    schema = {
        "type": "OBJECT",
        "properties": {
            "strategySummary": {"type": "STRING"},
            "offers": {
                "type": "ARRAY",
                "items": {
                    "type": "OBJECT",
                    "properties": {
                        "title": {"type": "STRING"},
                        "type": {
                            "type": "STRING",
                            "enum": [
                                "payment_recovery",
                                "loyalty",
                                "personalized",
                                "slow_moving",
                                "festival",
                                "repeat_purchase",
                                "combo",
                                "bulk",
                                "clearance",
                            ],
                        },
                        "items": {
                            "type": "ARRAY",
                            "items": {
                                "type": "OBJECT",
                                "properties": {
                                    "productId": {"type": "STRING"},
                                    "quantity": {"type": "NUMBER"},
                                },
                                "required": ["productId", "quantity"],
                            },
                        },
                        "offerPrice": {"type": "NUMBER"},
                        "validityDays": {"type": "INTEGER"},
                        "targetCustomerIds": {"type": "ARRAY", "items": {"type": "STRING"}},
                        "reasoning": {"type": "STRING"},
                        "targetAudience": {"type": "STRING"},
                        "promoMessage": {"type": "STRING"},
                    },
                    "required": [
                        "title",
                        "type",
                        "items",
                        "offerPrice",
                        "reasoning",
                        "targetAudience",
                        "promoMessage",
                    ],
                },
            },
        },
        "required": ["strategySummary", "offers"],
    }

    result = await call_gemini_json(
        system_instruction=system_instruction,
        user_prompt=user_prompt,
        response_schema=schema,
        temperature=0.4,
    )

    raw_offers = result.get("offers", []) or []
    verified_offers = compute_safe_offers(raw_offers, products_by_id, customers_by_id)
    rejected_count = max(0, len(raw_offers[:6]) - len(verified_offers))
    return {
        "strategySummary": str(result.get("strategySummary", "")),
        "offers": verified_offers,
        "rejectedCount": rejected_count,
    }


@app.post("/api/ai/ask")
async def ask_shop(
    req: AskShopRequest,
    _claims: dict[str, Any] = Depends(require_auth_claims),
) -> dict[str, Any]:
    # Exclude a trailing duplicate of the current question if a client included it in history.
    prior_history = list(req.history)
    if (
        prior_history
        and prior_history[-1].role == "user"
        and prior_history[-1].content.strip() == req.question.strip()
    ):
        prior_history.pop()

    is_first_response = not any(t.role == "assistant" for t in prior_history)
    target_lang = resolve_conversation_language(req.question, prior_history, req.language)
    language_instruction = build_language_instruction(target_lang)

    if is_first_response:
        greeting_rule = (
            "This is the first response of a new conversation. Begin with one brief, natural "
            "greeting matching the response language (e.g., 'Namaste!' in English, 'नमस्ते!' in Hindi, "
            "or 'నమస్కారం!' in Telugu), then answer directly."
        )
    else:
        greeting_rule = (
            "This is a follow-up turn in an ongoing conversation where a greeting has already been shown. "
            "Do NOT start with or repeat any greeting (no Namaste, Namaskar, Hello, Hi, Welcome, "
            "नमस्ते, नमस्कार, हेलो, హలో, నమస్కారం, or నమస్తే). Maintain context from RECENT CHAT HISTORY "
            "and answer naturally and directly."
        )

    system_instruction = (
        f"{language_instruction}\n"
        "You are DukaanMitra AI, a trusted, practical business advisor for an Indian kirana shopkeeper. "
        "Answer the shopkeeper's question strictly using the LIVE SHOP RECORDS JSON provided below. "
        "Never invent numbers or customers that are not in the data. If something isn't available, say so clearly. "
        "Be concise, helpful, and actionable. Preserve all financial calculations, product names, "
        "customer names, and ₹ currency values exactly.\n"
        f"{greeting_rule}"
    )

    recent_history = [
        {"role": t.role, "content": t.content} for t in prior_history[-10:]
    ]

    user_prompt = (
        f"RESPONSE LANGUAGE: {LANGUAGE_NAMES[target_lang]}\n\n"
        f"LIVE SHOP RECORDS:\n{json.dumps(req.shopContext, ensure_ascii=False)}\n\n"
        f"RECENT CHAT HISTORY:\n{json.dumps(recent_history, ensure_ascii=False)}\n\n"
        f"SHOPKEEPER QUESTION: {req.question}"
    )

    schema = {
        "type": "OBJECT",
        "properties": {
            "answer": {"type": "STRING"},
            "highlights": {"type": "ARRAY", "items": {"type": "STRING"}},
            "followUps": {"type": "ARRAY", "items": {"type": "STRING"}},
        },
        "required": ["answer", "highlights", "followUps"],
    }

    result = await call_gemini_json(
        system_instruction=system_instruction,
        user_prompt=user_prompt,
        response_schema=schema,
        temperature=0.2,
    )

    answer = str(result.get("answer", "")).strip()
    if not is_first_response:
        answer = strip_leading_greeting(answer)

    return {
        "answer": answer,
        "highlights": [str(h) for h in result.get("highlights", [])][:4],
        "followUps": [str(f) for f in result.get("followUps", [])][:3],
        "detectedLanguage": target_lang,
    }


@app.post("/api/ai/reminder")
async def generate_reminder(
    req: ReminderRequest,
    _claims: dict[str, Any] = Depends(require_auth_claims),
) -> dict[str, Any]:
    system_instruction = (
        "You write respectful, culturally appropriate WhatsApp payment reminder messages "
        "for small Indian neighborhood kirana shops. Keep it short (3-5 lines), warm, clear about "
        "the exact ₹ balance, include UPI ID if given, and never sound rude or threatening. "
        f"Write the message in {LANGUAGE_NAMES[req.language]}."
    )

    user_prompt = (
        f"Shop name: {req.shopName}\n"
        f"Customer name: {req.customerName}\n"
        f"Pending balance: Rs. {req.balance:.2f}\n"
        f"Days since oldest unpaid credit: {req.overdueDays}\n"
        f"Recent items: {', '.join(req.recentItems) or 'monthly groceries'}\n"
        f"UPI ID: {req.upiId or 'Not provided'}\n"
        f"Tone: {req.tone}"
    )

    schema = {
        "type": "OBJECT",
        "properties": {
            "message": {"type": "STRING"},
        },
        "required": ["message"],
    }

    result = await call_gemini_json(
        system_instruction=system_instruction,
        user_prompt=user_prompt,
        response_schema=schema,
        temperature=0.4,
    )

    return {
        "message": str(result.get("message", "")),
        "language": req.language,
        "tone": req.tone,
    }


# ---------- Sarvam AI Telugu TTS Fallback ----------

SARVAM_TTS_URL = "https://api.sarvam.ai/text-to-speech"
_SARVAM_CODEC_MIME = {
    "mp3": "audio/mpeg",
    "wav": "audio/wav",
    "aac": "audio/aac",
    "opus": "audio/ogg",
    "flac": "audio/flac",
}
# Small bounded LRU cache for repeated Telugu announcements (saves latency & credits).
_TELUGU_TTS_CACHE: OrderedDict[tuple[str, str, str, str], tuple[bytes, str]] = OrderedDict()
_TELUGU_TTS_CACHE_MAX = 32


class TeluguTtsRequest(BaseModel):
    text: str = Field(min_length=1, max_length=2500)
    speaker: str | None = Field(default=None, max_length=64)


def get_sarvam_api_key() -> str:
    load_dotenv(BASE_DIR / ".env", override=False)
    key = os.getenv("SARVAM_API_KEY", "").strip()
    if not key or key == "your_sarvam_api_key_here":
        return ""
    return key


def get_sarvam_tts_config() -> tuple[str, str, str]:
    load_dotenv(BASE_DIR / ".env", override=False)
    model = os.getenv("SARVAM_TTS_MODEL", "bulbul:v3").strip() or "bulbul:v3"
    speaker = os.getenv("SARVAM_TTS_SPEAKER", "priya").strip() or "priya"
    codec = os.getenv("SARVAM_TTS_CODEC", "mp3").strip().lower() or "mp3"
    if codec not in _SARVAM_CODEC_MIME:
        codec = "mp3"
    return model, speaker, codec


async def synthesize_telugu_sarvam(
    text: str,
    speaker_override: str | None = None,
) -> tuple[bytes, str]:
    """Call Sarvam AI Bulbul REST API strictly server-side and return decoded audio bytes."""
    api_key = get_sarvam_api_key()
    if not api_key:
        raise HTTPException(
            status_code=503,
            detail={
                "code": "TTS_NOT_CONFIGURED",
                "message": (
                    "Telugu voice fallback is not configured. Add SARVAM_API_KEY in server/.env "
                    "and restart the FastAPI server."
                ),
            },
        )

    model, default_speaker, codec = get_sarvam_tts_config()
    speaker = (speaker_override or "").strip() or default_speaker
    cache_key = (text, model, speaker, codec)

    if cache_key in _TELUGU_TTS_CACHE:
        _TELUGU_TTS_CACHE.move_to_end(cache_key)
        return _TELUGU_TTS_CACHE[cache_key]

    payload: dict[str, Any] = {
        "text": text,
        "language_code": "te-IN",
        "model": model,
        "speaker": speaker,
        "output_audio_codec": codec,
    }

    try:
        async with httpx.AsyncClient(timeout=20.0) as client:
            response = await client.post(
                SARVAM_TTS_URL,
                headers={
                    "Content-Type": "application/json",
                    "api-subscription-key": api_key,
                },
                json=payload,
            )
    except httpx.TimeoutException as exc:
        raise HTTPException(
            status_code=504,
            detail={
                "code": "TTS_TIMEOUT",
                "message": "Sarvam Telugu TTS timed out. Please try again.",
            },
        ) from exc
    except httpx.RequestError as exc:
        raise HTTPException(
            status_code=502,
            detail={
                "code": "TTS_NETWORK_ERROR",
                "message": f"Could not reach Sarvam TTS service: {exc}",
            },
        ) from exc

    if response.status_code >= 400:
        try:
            err_body = response.json()
            err_msg = (
                err_body.get("error", {}).get("message")
                if isinstance(err_body.get("error"), dict)
                else err_body.get("message") or response.text[:250]
            )
        except Exception:
            err_msg = response.text[:250]
        raise HTTPException(
            status_code=502,
            detail={
                "code": "TTS_UPSTREAM_ERROR",
                "message": f"Sarvam TTS returned HTTP {response.status_code}: {err_msg}",
            },
        )

    try:
        body = response.json()
        audios = body.get("audios")
        if not isinstance(audios, list) or not audios or not isinstance(audios[0], str):
            raise ValueError("Missing base64 audio payload in response.")
        audio_bytes = base64.b64decode(audios[0])
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail={
                "code": "TTS_BAD_RESPONSE",
                "message": f"Invalid audio response from Sarvam TTS: {exc}",
            },
        ) from exc

    if not audio_bytes:
        raise HTTPException(
            status_code=502,
            detail={"code": "TTS_EMPTY_AUDIO", "message": "Sarvam TTS returned empty audio."},
        )

    mime_type = _SARVAM_CODEC_MIME.get(codec, "audio/mpeg")
    _TELUGU_TTS_CACHE[cache_key] = (audio_bytes, mime_type)
    while len(_TELUGU_TTS_CACHE) > _TELUGU_TTS_CACHE_MAX:
        _TELUGU_TTS_CACHE.popitem(last=False)
    return audio_bytes, mime_type


@app.get("/api/tts/status")
async def tts_status() -> dict[str, Any]:
    model, speaker, codec = get_sarvam_tts_config()
    return {
        "provider": "sarvam",
        "language": "te-IN",
        "model": model,
        "speaker": speaker,
        "codec": codec,
        "configured": bool(get_sarvam_api_key()),
    }


@app.post("/api/tts/telugu")
async def telugu_tts(
    req: TeluguTtsRequest,
    _claims: dict[str, Any] = Depends(require_auth_claims),
) -> Response:
    cleaned_text = req.text.strip()
    if not cleaned_text:
        raise HTTPException(
            status_code=422,
            detail={"code": "TTS_EMPTY_TEXT", "message": "Text cannot be empty."},
        )
    audio_bytes, mime_type = await synthesize_telugu_sarvam(cleaned_text, req.speaker)
    return Response(
        content=audio_bytes,
        media_type=mime_type,
        headers={"X-TTS-Provider": "sarvam"},
    )
