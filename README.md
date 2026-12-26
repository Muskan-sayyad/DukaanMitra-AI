# DukaanMitra AI

An intelligent, multilingual AI business assistant for small Indian **kirana** shop owners.

## Features
- **Multilingual Voice Billing (Telugu, Hindi, English):** Speak naturally using the Web Speech API or type commands; Gemini AI extracts customer, items, quantities, unit conversions, and payment mode into an editable bill draft.
- **Customers & Credit Ledger:** Manage customer profiles, phone numbers, preferred languages, credit limits, and live derived balances (`sum(credit) - sum(payments)`).
- **WhatsApp Payment Reminders:** Generate polite multilingual reminders (via instant templates or Gemini AI personalization) with exact balances and UPI ID, plus one-click copy and `wa.me` launch.
- **Smart Promotional Offers:** Real cost/margin math runs locally + backend guardrails verify every AI-suggested combo stays profitable.
- **Ask Your Shop AI:** Conversational Q&A grounded strictly in your live bills, stock, profit margins, and credit balances.
- **Inventory & Margins:** Full CRUD with live rupee/percentage margin calculation, low-stock alerts, and multilingual voice aliases.
- **Secure Architecture:** The `GEMINI_API_KEY` stays strictly in the local Python FastAPI proxy (`server/.env`) — never exposed in React/browser code.

## Quick Start (2 Terminals)

### 1. Start the Python FastAPI AI Proxy
```bash
cd server
cp .env.example .env
# Edit server/.env and add your real GEMINI_API_KEY from https://aistudio.google.com/apikey
.venv/bin/uvicorn main:app --reload --port 8000
```

### 2. Start the React + Vite Frontend
```bash
export NVM_DIR="$HOME/.nvm" && . "$NVM_DIR/nvm.sh"
npm run dev
```

Open `http://localhost:5173`. Vite automatically proxies `/api/*` requests to `http://127.0.0.1:8000`.

## Running Tests & Production Build
```bash
# Frontend TypeScript check, Vitest unit tests & production build
npm run typecheck
npm test
npm run build

# Backend pytest unit tests
server/.venv/bin/pytest server/test_main.py
```
