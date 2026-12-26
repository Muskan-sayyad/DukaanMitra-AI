"""Unit tests for DukaanMitra AI FastAPI backend logic."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from auth import require_auth_claims
from main import (
    ChatTurn,
    CustomerOfferSummaryInput,
    ProductInput,
    app,
    compute_safe_offers,
    detect_message_language,
    extract_json_object,
    resolve_conversation_language,
    strip_leading_greeting,
)

client = TestClient(app)


@pytest.fixture(autouse=True)
def _mock_authenticated_ai_requests(request: pytest.FixtureRequest):
    """Existing AI/TTS tests run as an authenticated user unless marked no_auth."""
    if "no_auth" in request.keywords:
        yield
        return
    app.dependency_overrides[require_auth_claims] = lambda: {
        "sub": "test-user-main",
        "email": "shopkeeper@example.com",
        "aud": "authenticated",
    }
    try:
        yield
    finally:
        app.dependency_overrides.pop(require_auth_claims, None)


def test_extract_json_plain_and_fenced():
    assert extract_json_object('{"ok": true}') == {"ok": True}
    fenced = "```json\n{\"items\": [1, 2]}\n```"
    assert extract_json_object(fenced) == {"items": [1, 2]}
    wrapped = "Here is the output:\n{\"customerName\": \"Raju\"}\nDone."
    assert extract_json_object(wrapped) == {"customerName": "Raju"}


def test_compute_safe_offers_prevents_loss():
    products = {
        "p1": ProductInput(
            id="p1",
            name="Sona Masoori Rice",
            unit="kg",
            costPrice=52,
            sellingPrice=64,
            stock=40,
        ),
        "p2": ProductInput(
            id="p2",
            name="Toor Dal",
            unit="kg",
            costPrice=130,
            sellingPrice=160,
            stock=18,
        ),
    }

    offers = compute_safe_offers(
        [
            {
                "title": "Loss-Leader Combo",
                "type": "combo",
                "items": [
                    {"productId": "p1", "quantity": 2},
                    {"productId": "p2", "quantity": 1},
                ],
                "offerPrice": 100,  # Below total cost (234)! Guardrail must raise it.
                "reasoning": "Bundle staples",
                "targetAudience": "Families",
                "promoMessage": "Save big!",
            }
        ],
        products,
    )

    assert len(offers) == 1
    assert offers[0]["unitCostTotal"] == 234.0
    assert offers[0]["offerPrice"] >= 234.0 * 1.04 - 1
    assert offers[0]["estimatedProfit"] > 0
    assert offers[0]["profitMarginPct"] > 0


def test_health_endpoint_does_not_expose_key(monkeypatch):
    monkeypatch.setattr("main.get_api_key", lambda: "")
    response = client.get("/api/health")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["provider"] == "gemini"
    assert "apiKey" not in body


def test_parse_bill_returns_503_when_key_missing(monkeypatch):
    monkeypatch.setattr("main.get_api_key", lambda: "")
    response = client.post(
        "/api/ai/parse-bill",
        json={
            "transcript": "Raju 2 kg rice udhaar",
            "language": "en",
            "products": [],
            "customers": [],
        },
    )
    assert response.status_code == 503
    assert response.json()["detail"]["code"] == "AI_NOT_CONFIGURED"


def test_strip_leading_greeting_multilingual():
    assert strip_leading_greeting("Namaste! Raju owes ₹1,250.") == "Raju owes ₹1,250."
    assert strip_leading_greeting("Hello, Namaste! Total profit is ₹900.") == "Total profit is ₹900."
    assert strip_leading_greeting("नमस्ते जी! सबसे ज़्यादा उधार रमेश का है।") == "सबसे ज़्यादा उधार रमेश का है।"
    assert strip_leading_greeting("నమస్కారం గారు, రాజు బాకీ ₹1,250 ఉంది.") == "రాజు బాకీ ₹1,250 ఉంది."
    assert strip_leading_greeting("Raju owes ₹1,250.") == "Raju owes ₹1,250."
    assert strip_leading_greeting("Namaste!") == "Namaste!"


def test_ask_shop_greeting_only_on_first_response(monkeypatch):
    calls: list[dict] = []

    async def fake_call_gemini_json(*, system_instruction, user_prompt, response_schema=None, temperature=0.2):
        calls.append({"system": system_instruction, "prompt": user_prompt})
        return {
            "answer": "Namaste! Raju Yadav has ₹1,250 pending.",
            "highlights": ["₹1,250 pending"],
            "followUps": ["What is his phone number?"],
        }

    monkeypatch.setattr("main.call_gemini_json", fake_call_gemini_json)

    # 1. Fresh conversation (no prior assistant turn): greeting allowed and preserved.
    res_first = client.post(
        "/api/ai/ask",
        json={
            "question": "Who has the highest pending credit?",
            "language": "en",
            "shopContext": {"summary": {"totalPendingCredit": 1250}},
            "history": [],
        },
    )
    assert res_first.status_code == 200
    assert "first response of a new conversation" in calls[-1]["system"]
    assert res_first.json()["answer"].startswith("Namaste!")

    # 2. Follow-up turn (prior assistant turn exists): greeting forbidden & stripped; context preserved.
    res_followup = client.post(
        "/api/ai/ask",
        json={
            "question": "What is his phone number?",
            "language": "en",
            "shopContext": {"customers": [{"name": "Raju Yadav", "phone": "9848012345"}]},
            "history": [
                {"role": "user", "content": "Who has the highest pending credit?"},
                {"role": "assistant", "content": "Namaste! Raju Yadav has ₹1,250 pending."},
                {"role": "user", "content": "What is his phone number?"},  # duplicate trailing turn
            ],
        },
    )
    assert res_followup.status_code == 200
    assert "Do NOT start with or repeat any greeting" in calls[-1]["system"]
    assert res_followup.json()["answer"] == "Raju Yadav has ₹1,250 pending."
    # Duplicate trailing question should not appear twice inside RECENT CHAT HISTORY.
    assert calls[-1]["prompt"].count("What is his phone number?") == 1
    assert "Raju Yadav has ₹1,250 pending." in calls[-1]["prompt"]


def test_ask_shop_strips_repeated_greetings_in_hindi_and_telugu(monkeypatch):
    answers = {
        "hi": "नमस्ते! कुल बिक्री ₹5,400 है।",
        "te": "నమస్కారం! మొత్తం అమ్మకాలు ₹5,400.",
    }

    async def fake_call_gemini_json(*, system_instruction, user_prompt, response_schema=None, temperature=0.2):
        lang = "hi" if "Hindi" in system_instruction else "te"
        return {"answer": answers[lang], "highlights": [], "followUps": []}

    monkeypatch.setattr("main.call_gemini_json", fake_call_gemini_json)

    for lang, expected in [
        ("hi", "कुल बिक्री ₹5,400 है।"),
        ("te", "మొత్తం అమ్మకాలు ₹5,400."),
    ]:
        res = client.post(
            "/api/ai/ask",
            json={
                "question": "Sales?",
                "language": lang,
                "shopContext": {},
                "history": [{"role": "assistant", "content": "Welcome"}],
            },
        )
        assert res.status_code == 200
        assert res.json()["answer"] == expected


def test_detect_message_language_multilingual_and_mixed():
    # Pure native scripts
    assert detect_message_language("ఎక్కువ బాకీ ఉన్న కస్టమర్ ఎవరు?") == "te"
    assert detect_message_language("सबसे ज़्यादा उधार किसका बाकी है?") == "hi"
    assert detect_message_language("Who has the highest pending credit balance?") == "en"

    # Mixed script + English business terms
    assert detect_message_language("Raju pending balance ఎంత ఉంది?") == "te"
    assert detect_message_language("Ramesh ka total udhaar कितना है?") == "hi"

    # Romanized mixed Tenglish & Hinglish
    assert detect_message_language("Raju gariki pending balance entha undi?") == "te"
    assert detect_message_language("Sabse zyada udhaar kiska hai?") == "hi"
    assert detect_message_language("aaj ki sales aur munafa kitna hua?") == "hi"

    # Explicit language requests override script/words
    assert detect_message_language("Tell me in Telugu who owes the most") == "te"
    assert detect_message_language("Reply in Hindi: total profit") == "hi"
    assert detect_message_language("In English: రాజు బాకీ ఎంత?") == "en"

    # Ambiguous short follow-ups return None so conversation language persists
    assert detect_message_language("Sales?") is None
    assert detect_message_language("Raju?") is None
    assert detect_message_language("2?") is None


def test_resolve_conversation_language_persists_until_switched():
    history_te = [
        ChatTurn(role="assistant", content="Namaste! Ask me anything."),
        ChatTurn(role="user", content="రాజు బాకీ ఎంత?"),
        ChatTurn(role="assistant", content="రాజు యాదవ్ బాకీ ₹1,250 ఉంది."),
    ]
    # Short follow-up keeps Telugu even if UI fallback is English
    assert resolve_conversation_language("phone?", history_te, "en") == "te"
    # Switching to Hindi changes language cleanly
    assert resolve_conversation_language("अब कुल मुनाफा बताओ", history_te, "en") == "hi"
    # Switching to English changes language cleanly
    assert resolve_conversation_language("What is my total profit today?", history_te, "te") == "en"


def test_ask_shop_overrides_ui_english_when_user_asks_in_telugu_or_hindi(monkeypatch):
    captured: list[dict] = []

    async def fake_call_gemini_json(*, system_instruction, user_prompt, response_schema=None, temperature=0.2):
        captured.append({"system": system_instruction, "prompt": user_prompt})
        if "Telugu script" in system_instruction:
            return {"answer": "నమస్కారం! రాజు యాదవ్ బాకీ ₹1,250 ఉంది.", "highlights": [], "followUps": []}
        if "Devanagari script" in system_instruction:
            return {"answer": "नमस्ते! रमेश का उधार ₹850 है।", "highlights": [], "followUps": []}
        return {"answer": "Raju Yadav owes ₹1,250.", "highlights": [], "followUps": []}

    monkeypatch.setattr("main.call_gemini_json", fake_call_gemini_json)

    # UI language is 'en', user asks in Telugu script + English
    res_te = client.post(
        "/api/ai/ask",
        json={
            "question": "Raju pending balance ఎంత?",
            "language": "en",
            "shopContext": {"customers": [{"name": "Raju Yadav", "pendingBalance": 1250}]},
            "history": [{"role": "assistant", "content": "Namaste! Ask me anything."}],
        },
    )
    assert res_te.status_code == 200
    assert res_te.json()["detectedLanguage"] == "te"
    assert "Telugu script" in captured[-1]["system"]
    assert "Do NOT translate the response into English" in captured[-1]["system"]
    assert res_te.json()["answer"] == "రాజు యాదవ్ బాకీ ₹1,250 ఉంది."

    # UI language is 'en', user asks in Hindi Devanagari + English
    res_hi = client.post(
        "/api/ai/ask",
        json={
            "question": "Ramesh ka pending balance कितना है?",
            "language": "en",
            "shopContext": {"customers": [{"name": "Ramesh Sharma", "pendingBalance": 850}]},
            "history": [{"role": "assistant", "content": "Namaste! Ask me anything."}],
        },
    )
    assert res_hi.status_code == 200
    assert res_hi.json()["detectedLanguage"] == "hi"
    assert "Devanagari script" in captured[-1]["system"]
    assert "Do NOT translate the response into English" in captured[-1]["system"]
    assert res_hi.json()["answer"] == "रमेश का उधार ₹850 है।"


def test_automatic_language_switching_across_consecutive_messages(monkeypatch):
    captured_systems: list[str] = []
    mock_answers = {
        "te": "నమస్కారం! రాజు యాదవ్ బాకీ ₹1,250 ఉంది.",
        "hi": "नमस्ते! कुल मुनाफा ₹900 है।",
        "en": "Namaste! Your average bill value is ₹480.",
    }

    async def fake_call_gemini_json(*, system_instruction, user_prompt, response_schema=None, temperature=0.2):
        captured_systems.append(system_instruction)
        if "Telugu script" in system_instruction:
            return {"answer": mock_answers["te"], "highlights": [], "followUps": []}
        if "Devanagari script" in system_instruction:
            return {"answer": mock_answers["hi"], "highlights": [], "followUps": []}
        return {"answer": mock_answers["en"], "highlights": [], "followUps": []}

    monkeypatch.setattr("main.call_gemini_json", fake_call_gemini_json)

    # Start with the default Namaste welcome message (no manual language selection used).
    history = [
        {"role": "assistant", "content": "Namaste! Ask me anything about your sales, profit margins, low-stock items, or pending customer balances in English, Hindi, or Telugu."}
    ]

    turns = [
        ("ఎక్కువ బాకీ ఎవరిది?", "te", "Telugu script", "రాజు యాదవ్ బాకీ ₹1,250 ఉంది."),
        ("अब कुल मुनाफा बताओ", "hi", "Devanagari script", "कुल मुनाफा ₹900 है।"),
        ("What is my average bill value today?", "en", "natural English", "Your average bill value is ₹480."),
        ("Raju pending balance ఎంత?", "te", "Telugu script", "రాజు యాదవ్ బాకీ ₹1,250 ఉంది."),
        ("Ramesh ka total udhaar कितना है?", "hi", "Devanagari script", "कुल मुनाफा ₹900 है।"),
        ("phone?", "hi", "Devanagari script", "कुल मुनाफा ₹900 है।"),
        ("Raju gariki entha baaki undi?", "te", "Telugu script", "రాజు యాదవ్ బాకీ ₹1,250 ఉంది."),
        ("profit?", "te", "Telugu script", "రాజు యాదవ్ బాకీ ₹1,250 ఉంది."),
        ("English please", "en", "natural English", "Your average bill value is ₹480."),
    ]

    for question, expected_lang, expected_prompt_hint, expected_answer in turns:
        res = client.post(
            "/api/ai/ask",
            json={
                "question": question,
                "language": "en",  # UI fallback stays English throughout to prove auto-detection drives every switch
                "shopContext": {"summary": {"totalProfit": 900, "averageBillValue": 480}},
                "history": history,
            },
        )
        assert res.status_code == 200
        body = res.json()
        assert body["detectedLanguage"] == expected_lang, f"Failed on turn: {question}"
        assert expected_prompt_hint in captured_systems[-1]
        assert body["answer"] == expected_answer
        # Never repeat Namaste / नमस्ते / నమస్కారం in any AI response.
        for greeting in ("Namaste", "नमस्ते", "నమస్కారం"):
            assert not body["answer"].startswith(greeting)

        history.append({"role": "user", "content": question})
        history.append({"role": "assistant", "content": body["answer"]})


def test_health_reflects_real_gemini_reachability(monkeypatch):
    monkeypatch.setattr("main.get_api_key", lambda: "fake-test-key-not-real")

    async def unreachable(api_key: str, model: str):
        return False, "Cannot reach Gemini API from backend."

    monkeypatch.setattr("main.probe_gemini_reachable", unreachable)
    res_down = client.get("/api/health")
    assert res_down.status_code == 200
    body_down = res_down.json()
    assert body_down["aiConfigured"] is True
    assert body_down["geminiReachable"] is False
    assert body_down["aiAvailable"] is False
    assert "fake-test-key-not-real" not in str(body_down)

    async def reachable(api_key: str, model: str):
        return True, "Gemini API is reachable."

    monkeypatch.setattr("main.probe_gemini_reachable", reachable)
    res_up = client.get("/api/health")
    assert res_up.status_code == 200
    body_up = res_up.json()
    assert body_up["aiConfigured"] is True
    assert body_up["geminiReachable"] is True
    assert body_up["aiAvailable"] is True
    assert "fake-test-key-not-real" not in str(body_up)


def test_compute_safe_offers_stock_guardrail_and_customer_validation():
    products = {
        "p1": ProductInput(id="p1", name="Rice", unit="kg", costPrice=50, sellingPrice=65, stock=5),
        "p2": ProductInput(id="p2", name="Zero Stock Item", unit="kg", costPrice=40, sellingPrice=60, stock=0),
    }
    customers = {
        "c1": CustomerOfferSummaryInput(
            id="c1",
            name="Raju Yadav",
            preferredLanguage="te",
            outstandingBalance=900,
            overdueDays=6,
            totalSpending=2500,
            purchaseCount=3,
            hasPhone=True,
        )
    }

    offers = compute_safe_offers(
        [
            # Unsafe: requests qty > available stock (must be rejected)
            {
                "title": "Overstock Bundle",
                "type": "slow_moving",
                "items": [{"productId": "p1", "quantity": 10}],
                "offerPrice": 600,
                "reasoning": "Too many units",
                "targetAudience": "All",
                "promoMessage": "Offer",
            },
            # Unsafe: zero stock product (must be rejected)
            {
                "title": "Out of Stock Promo",
                "type": "combo",
                "items": [{"productId": "p2", "quantity": 1}],
                "offerPrice": 55,
                "reasoning": "Not available",
                "targetAudience": "All",
                "promoMessage": "Offer",
            },
            # Valid stock, too low price (must adjust price up & filter invalid customer ID)
            {
                "title": "Recovery Basket",
                "type": "payment_recovery",
                "items": [{"productId": "p1", "quantity": 2}],
                "offerPrice": 80,  # below cost 100
                "validityDays": 5,
                "targetCustomerIds": ["c1", "fake-customer-id", "c1"],
                "reasoning": "Pending recovery",
                "targetAudience": "Pending balance customers",
                "promoMessage": "Clear dues and save!",
            },
        ],
        products,
        customers,
    )

    assert len(offers) == 1
    offer = offers[0]
    assert offer["profitSafetyStatus"] == "price_adjusted"
    assert offer["estimatedProfit"] > 0
    assert offer["targetCustomerIds"] == ["c1"]
    assert offer["targetCustomerNames"] == ["Raju Yadav"]
    assert offer["maxBundlesInStock"] == 2
    assert offer["validityDays"] == 5
    assert "900" in offer["estimatedBusinessBenefit"]
    assert offer["safetyNotes"]


def test_suggest_offers_endpoint_backward_compatible_and_privacy_safe(monkeypatch):
    captured_prompts: list[str] = []

    async def fake_call_gemini_json(*, system_instruction, user_prompt, response_schema=None, temperature=0.4):
        captured_prompts.append(user_prompt)
        return {
            "strategySummary": "Focus on recovery and loyalty.",
            "offers": [
                {
                    "title": "Loyal Rice Offer",
                    "type": "loyalty",
                    "items": [{"productId": "p1", "quantity": 2}],
                    "offerPrice": 120,
                    "validityDays": 7,
                    "targetCustomerIds": ["c1", "nonexistent-id"],
                    "reasoning": "Reward repeat customer",
                    "targetAudience": "Loyal buyers",
                    "promoMessage": "Thank you for shopping!",
                },
                {
                    "title": "Invalid Stock Offer",
                    "type": "slow_moving",
                    "items": [{"productId": "p1", "quantity": 99}],
                    "offerPrice": 5000,
                    "reasoning": "Should be dropped",
                    "targetAudience": "All",
                    "promoMessage": "No stock",
                },
            ],
        }

    monkeypatch.setattr("main.call_gemini_json", fake_call_gemini_json)

    # 1. Legacy payload (no customers field) still works seamlessly.
    res_legacy = client.post(
        "/api/ai/suggest-offers",
        json={
            "shopName": "Test Shop",
            "language": "en",
            "products": [{"id": "p1", "name": "Rice", "unit": "kg", "costPrice": 50, "sellingPrice": 65, "stock": 10}],
        },
    )
    assert res_legacy.status_code == 200
    assert len(res_legacy.json()["offers"]) == 1
    assert res_legacy.json()["rejectedCount"] == 1
    assert res_legacy.json()["offers"][0]["targetCustomerIds"] == []

    # 2. Customer-aware payload validates customer IDs and never leaks phone numbers.
    res_customers = client.post(
        "/api/ai/suggest-offers",
        json={
            "shopName": "Test Shop",
            "language": "en",
            "products": [{"id": "p1", "name": "Rice", "unit": "kg", "costPrice": 50, "sellingPrice": 65, "stock": 10}],
            "customers": [
                {
                    "id": "c1",
                    "name": "Raju Yadav",
                    "preferredLanguage": "te",
                    "outstandingBalance": 750,
                    "overdueDays": 4,
                    "totalSpending": 2400,
                    "purchaseCount": 3,
                    "hasPhone": True,
                }
            ],
        },
    )
    assert res_customers.status_code == 200
    data = res_customers.json()
    assert len(data["offers"]) == 1
    assert data["offers"][0]["targetCustomerIds"] == ["c1"]
    assert data["offers"][0]["targetCustomerNames"] == ["Raju Yadav"]
    assert data["offers"][0]["profitSafetyStatus"] == "verified_safe"
    assert "phone" not in captured_prompts[-1].lower()


def test_tts_status_never_exposes_sarvam_key(monkeypatch):
    monkeypatch.setattr("main.get_sarvam_api_key", lambda: "secret-sarvam-test-key")
    res = client.get("/api/tts/status")
    assert res.status_code == 200
    body = res.json()
    assert body["provider"] == "sarvam"
    assert body["language"] == "te-IN"
    assert body["configured"] is True
    assert "secret-sarvam-test-key" not in str(body)

    monkeypatch.setattr("main.get_sarvam_api_key", lambda: "")
    res_missing = client.get("/api/tts/status")
    assert res_missing.status_code == 200
    assert res_missing.json()["configured"] is False


def test_telugu_tts_returns_503_when_key_missing(monkeypatch):
    import main as server_main

    server_main._TELUGU_TTS_CACHE.clear()
    monkeypatch.setattr("main.get_sarvam_api_key", lambda: "")
    res = client.post("/api/tts/telugu", json={"text": "నమస్కారం రాజు గారు"})
    assert res.status_code == 503
    assert res.json()["detail"]["code"] == "TTS_NOT_CONFIGURED"


def test_telugu_tts_rejects_empty_text():
    res = client.post("/api/tts/telugu", json={"text": "   "})
    assert res.status_code == 422


def test_telugu_tts_synthesizes_and_caches_audio(monkeypatch):
    import base64
    import main as server_main

    server_main._TELUGU_TTS_CACHE.clear()
    monkeypatch.setattr("main.get_sarvam_api_key", lambda: "fake-sarvam-key")
    monkeypatch.setattr("main.get_sarvam_tts_config", lambda: ("bulbul:v3", "priya", "mp3"))

    calls = {"count": 0}
    fake_mp3 = b"ID3-fake-telugu-mp3-bytes"
    b64_audio = base64.b64encode(fake_mp3).decode("ascii")

    class FakeResponse:
        status_code = 200
        text = ""

        def json(self):
            return {"audios": [b64_audio]}

    class FakeAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, url, headers=None, json=None):
            calls["count"] += 1
            assert url == server_main.SARVAM_TTS_URL
            assert headers["api-subscription-key"] == "fake-sarvam-key"
            assert json["language_code"] == "te-IN"
            assert json["model"] == "bulbul:v3"
            assert json["speaker"] == "priya"
            assert json["output_audio_codec"] == "mp3"
            return FakeResponse()

    monkeypatch.setattr("main.httpx.AsyncClient", FakeAsyncClient)

    res1 = client.post("/api/tts/telugu", json={"text": "రాజు 200 రూపాయలు చెల్లించారు."})
    assert res1.status_code == 200
    assert res1.headers["content-type"] == "audio/mpeg"
    assert res1.headers["x-tts-provider"] == "sarvam"
    assert res1.content == fake_mp3
    assert calls["count"] == 1

    # Second identical call hits the in-memory LRU cache without calling Sarvam again.
    res2 = client.post("/api/tts/telugu", json={"text": "రాజు 200 రూపాయలు చెల్లించారు."})
    assert res2.status_code == 200
    assert res2.content == fake_mp3
    assert calls["count"] == 1
