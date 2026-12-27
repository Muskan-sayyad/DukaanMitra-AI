import React, { useState } from 'react';
import {
  ArrowRight,
  BellRing,
  BookOpen,
  Bot,
  CheckCircle2,
  ClipboardCheck,
  CloudCog,
  Cpu,
  Database,
  ExternalLink,
  Github,
  IndianRupee,
  Languages,
  Menu,
  Mic,
  Save,
  ShieldCheck,
  Sparkles,
  Store,
  Users,
  Volume2,
  WifiOff,
  X,
} from 'lucide-react';

const LIVE_APP_URL = 'https://dukaan-mitra-ai-one.vercel.app';
const GITHUB_URL = 'https://github.com/Muskan-sayyad/DukaanMitra-AI';

const NAV_LINKS = [
  { label: 'Problem', href: '#problem' },
  { label: 'Features', href: '#features' },
  { label: 'How It Works', href: '#how-it-works' },
  { label: 'Technology', href: '#technology' },
];

const PROBLEMS = [
  {
    icon: BookOpen,
    accent: 'orange' as const,
    title: 'Manual Billing Bottlenecks',
    desc: 'Writing bills and calculating fractional weights (500g, 2 kg, 1 L) by hand slows busy queues and invites arithmetic mistakes.',
  },
  {
    icon: Users,
    accent: 'teal' as const,
    title: 'Scattered Customer Records',
    desc: 'Names, phone numbers, and repeat orders get buried across notebooks — making similar names like Hari and Harish easy to confuse.',
  },
  {
    icon: IndianRupee,
    accent: 'orange' as const,
    title: 'Credit & Payment Tracking',
    desc: 'Tracking informal udhaar / khata dues and partial repayments on paper leads to forgotten balances and awkward follow-ups.',
  },
  {
    icon: Languages,
    accent: 'teal' as const,
    title: 'Language & Typing Barriers',
    desc: 'Small-screen English forms slow down shopkeepers who naturally think and serve customers in Telugu, Hindi, and mixed English.',
  },
];

const FEATURES = [
  {
    icon: Mic,
    accent: 'teal' as const,
    title: 'Voice-Powered Billing',
    desc: 'Speak natural orders with Indian weights and payment modes. Gemini parses items, quantities, and unit conversions into editable bill drafts.',
  },
  {
    icon: Bot,
    accent: 'orange' as const,
    title: 'Multilingual AI Assistance',
    desc: 'Ask Your Shop AI detects Telugu, Hindi, English, or mixed phrasing automatically — grounded strictly in live bills, stock, and dues.',
  },
  {
    icon: Users,
    accent: 'teal' as const,
    title: 'Customer Management',
    desc: 'Auto-registers new customers on their first bill and enforces strict phone-first, exact-name matching so Hari and Harish stay separate.',
  },
  {
    icon: IndianRupee,
    accent: 'orange' as const,
    title: 'Credit & Payment Tracking',
    desc: 'Balances are derived live from ledger entries with 1-to-1 payment audit receipts and instant partial, full, or overpayment voice alerts.',
  },
  {
    icon: BellRing,
    accent: 'teal' as const,
    title: 'Smart Offers & Reminders',
    desc: 'Profit- and stock-guarded promotional combos plus respectful multilingual WhatsApp reminders that always require shopkeeper approval.',
  },
  {
    icon: CloudCog,
    accent: 'orange' as const,
    title: 'Cloud Sync & Secure Accounts',
    desc: 'Supabase Auth email/password login isolates every shop via PostgreSQL RLS, syncs across Chrome & Firefox, and stays usable offline.',
  },
];

const WORKFLOW_STEPS = [
  {
    step: '01',
    title: 'Speak',
    icon: Mic,
    accent: 'teal' as const,
    desc: 'Say the order naturally in Telugu, Hindi, or English — or type it in.',
    example: '“Raju gariki 2 kg rice, 1 L oil — khata lo rayandi”',
  },
  {
    step: '02',
    title: 'Review',
    icon: ClipboardCheck,
    accent: 'orange' as const,
    desc: 'Verify quantities, prices, matched customer identity, and payment mode in an editable draft.',
    example: '2 kg Rice + 1 L Oil · Matched: Raju · Mode: Credit',
  },
  {
    step: '03',
    title: 'Save',
    icon: Save,
    accent: 'teal' as const,
    desc: 'One click updates stock, saves the bill, records credit/payments, and plays voice confirmation.',
    example: 'Bill saved · Stock updated · Synced to Supabase',
  },
];

const TECH_STACK = [
  {
    name: 'React',
    role: 'Responsive UI & interactive workflows',
    icon: Sparkles,
    accent: 'teal' as const,
  },
  {
    name: 'TypeScript',
    role: 'Type-safe billing, ledger & matcher logic',
    icon: ShieldCheck,
    accent: 'orange' as const,
  },
  {
    name: 'FastAPI',
    role: 'Secure Python AI proxy & JWT verification',
    icon: Cpu,
    accent: 'teal' as const,
  },
  {
    name: 'Supabase',
    role: 'Auth, PostgreSQL & multi-shop RLS',
    icon: Database,
    accent: 'orange' as const,
  },
  {
    name: 'Gemini AI',
    role: 'Voice bill parsing, offers & shop Q&A',
    icon: Bot,
    accent: 'teal' as const,
  },
  {
    name: 'Sarvam AI',
    role: 'Bulbul v3 Telugu TTS voice fallback',
    icon: Volume2,
    accent: 'orange' as const,
  },
];

const WAVE_HEIGHTS = [16, 28, 22, 36, 18, 32, 24, 38, 20, 28, 14];

export const LandingPage: React.FC = () => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  return (
    <div className="min-h-screen bg-[#0B1220] text-[#F8FAFC]">
      {/* Sticky Glass Navigation */}
      <header className="sticky top-0 z-50 border-b border-[#233452]/70 bg-[#0B1220]/85 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3.5 sm:px-6 lg:px-8">
          <a href="#top" className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-[#14B8A6] to-[#0D9488] text-[#0B1220] shadow-lg shadow-[#14B8A6]/20">
              <Store className="h-5 w-5" />
            </div>
            <div className="leading-tight">
              <span className="text-base font-extrabold tracking-tight text-white">
                DukaanMitra <span className="text-[#2DD4BF]">AI</span>
              </span>
            </div>
          </a>

          <nav className="hidden items-center gap-7 md:flex">
            {NAV_LINKS.map((link) => (
              <a
                key={link.href}
                href={link.href}
                className="text-sm font-medium text-[#CBD5E1] transition hover:text-[#2DD4BF]"
              >
                {link.label}
              </a>
            ))}
          </nav>

          <div className="hidden items-center gap-3 md:flex">
            <a
              href={GITHUB_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#233452] bg-[#111C30] px-3.5 py-2 text-xs font-semibold text-[#CBD5E1] transition hover:border-[#14B8A6]/60 hover:text-white"
            >
              <Github className="h-3.5 w-3.5" />
              GitHub
            </a>
            <a
              href={LIVE_APP_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#14B8A6] px-4 py-2 text-xs font-bold text-[#0B1220] shadow-lg shadow-[#14B8A6]/20 transition hover:bg-[#2DD4BF]"
            >
              Try Live App
              <ArrowRight className="h-3.5 w-3.5" />
            </a>
          </div>

          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-label="Toggle navigation menu"
            className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[#233452] bg-[#111C30] text-[#CBD5E1] md:hidden"
          >
            {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="border-t border-[#233452] bg-[#0B1220] px-4 py-4 md:hidden">
            <div className="flex flex-col gap-2">
              {NAV_LINKS.map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  onClick={() => setMobileMenuOpen(false)}
                  className="rounded-xl px-3 py-2.5 text-sm font-medium text-[#CBD5E1] hover:bg-[#111C30] hover:text-white"
                >
                  {link.label}
                </a>
              ))}
              <div className="mt-2 flex flex-col gap-2 border-t border-[#233452] pt-3">
                <a
                  href={LIVE_APP_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#14B8A6] px-4 py-2.5 text-sm font-bold text-[#0B1220]"
                >
                  Try Live App
                  <ArrowRight className="h-4 w-4" />
                </a>
                <a
                  href={GITHUB_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#233452] bg-[#111C30] px-4 py-2.5 text-sm font-semibold text-[#CBD5E1]"
                >
                  <Github className="h-4 w-4" />
                  View on GitHub
                </a>
              </div>
            </div>
          </div>
        )}
      </header>

      <main id="top">
        {/* 1. HERO SECTION */}
        <section className="relative overflow-hidden bg-grid-navy pb-20 pt-14 sm:pb-24 sm:pt-20 lg:pb-28 lg:pt-24">
          {/* Ambient glow orbs */}
          <div className="pointer-events-none absolute -left-32 top-0 h-96 w-96 rounded-full bg-[#14B8A6]/15 blur-[120px]" />
          <div className="pointer-events-none absolute -right-24 bottom-0 h-96 w-96 rounded-full bg-[#F97316]/15 blur-[120px]" />

          <div className="relative mx-auto grid max-w-7xl grid-cols-1 items-center gap-12 px-4 sm:px-6 lg:grid-cols-12 lg:px-8">
            <div className="lg:col-span-6">
              <div className="animate-fade-up inline-flex items-center gap-2 rounded-full border border-[#14B8A6]/40 bg-[#0E333B]/80 px-3.5 py-1.5 text-xs font-bold tracking-wide text-[#2DD4BF]">
                <Sparkles className="h-3.5 w-3.5" />
                AI Launchpad Hackathon Project
              </div>

              <h1 className="animate-fade-up-delay-1 mt-6 text-4xl font-extrabold leading-[1.08] tracking-tight text-white sm:text-5xl lg:text-[3.5rem]">
                Your Smart Shop.{' '}
                <span className="bg-gradient-to-r from-[#2DD4BF] via-[#14B8A6] to-[#FB923C] bg-clip-text text-transparent">
                  Powered by AI.
                </span>
              </h1>

              <p className="animate-fade-up-delay-2 mt-5 max-w-xl text-base leading-relaxed text-[#CBD5E1] sm:text-lg">
                Meet DukaanMitra AI — your multilingual voice-first assistant for smarter kirana
                shop management.
              </p>

              <div className="animate-fade-up-delay-2 mt-8 flex flex-wrap items-center gap-3.5">
                <a
                  href="#features"
                  className="inline-flex items-center gap-2 rounded-2xl border border-[#233452] bg-[#111C30] px-6 py-3.5 text-sm font-bold text-white transition hover:border-[#14B8A6] hover:bg-[#15233C]"
                >
                  Explore Features
                </a>
                <a
                  href={LIVE_APP_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 rounded-2xl bg-gradient-to-r from-[#14B8A6] to-[#0D9488] px-6 py-3.5 text-sm font-extrabold text-[#0B1220] shadow-xl shadow-[#14B8A6]/25 transition hover:from-[#2DD4BF] hover:to-[#14B8A6]"
                >
                  Try Live App
                  <ArrowRight className="h-4 w-4" />
                </a>
              </div>

              {/* Compact capability strip */}
              <div className="mt-9 flex flex-wrap items-center gap-x-6 gap-y-3 text-xs font-semibold text-[#94A3B8]">
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4 text-[#14B8A6]" />
                  Telugu · Hindi · English
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <WifiOff className="h-4 w-4 text-[#F97316]" />
                  Offline-ready cache
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="h-4 w-4 text-[#14B8A6]" />
                  Multi-shop Auth &amp; RLS
                </span>
              </div>
            </div>

            {/* Hero Illustration Card */}
            <div className="relative lg:col-span-6">
              <div className="animate-float-slow relative overflow-hidden rounded-3xl border border-[#233452] bg-[#111C30] shadow-2xl shadow-black/50">
                <img
                  src="/landing/hero-kirana.jpg"
                  alt="DukaanMitra AI voice-powered kirana shop counter illustration"
                  className="aspect-[16/10] w-full object-cover"
                />
                <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0B1220]/90 via-transparent to-transparent" />

                {/* Floating Voice Waveform Overlay */}
                <div className="absolute bottom-4 left-4 right-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#14B8A6]/35 bg-[#0B1220]/85 px-4 py-3 backdrop-blur-md">
                  <div className="flex items-center gap-3">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#F97316]/20 text-[#FB923C]">
                      <Mic className="h-4 w-4" />
                    </div>
                    <div>
                      <div className="text-[11px] font-bold uppercase tracking-wide text-[#2DD4BF]">
                        Live Voice Parsing
                      </div>
                      <div className="text-xs font-medium text-[#E2E8F0]">
                        “2 kg rice, 1 L oil — Raju khata”
                      </div>
                    </div>
                  </div>
                  <div className="flex h-9 items-center gap-1" aria-hidden="true">
                    {WAVE_HEIGHTS.map((h, i) => (
                      <span
                        key={i}
                        className={`wave-bar w-1 rounded-full ${
                          i % 2 === 0 ? 'bg-[#14B8A6]' : 'bg-[#F97316]'
                        }`}
                        style={{
                          height: `${h}px`,
                          animationDelay: `${i * 0.09}s`,
                        }}
                      />
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 2. PROBLEM SECTION */}
        <section id="problem" className="border-t border-[#233452]/70 bg-[#0D1627] py-20 sm:py-24">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl">
              <span className="inline-flex items-center gap-2 rounded-full border border-[#F97316]/40 bg-[#382016] px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[#FB923C]">
                The Problem
              </span>
              <h2 className="mt-4 text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
                Running a neighbourhood kirana shop shouldn&apos;t mean juggling paper &amp; guesswork.
              </h2>
              <p className="mt-3 text-base leading-relaxed text-[#CBD5E1]">
                Every day, shopkeepers serve busy queues while keeping bills, customer dues, and
                inventory in their heads or worn notebooks.
              </p>
            </div>

            <div className="mt-12 grid grid-cols-1 items-center gap-10 lg:grid-cols-12">
              <div className="lg:col-span-5">
                <div className="overflow-hidden rounded-3xl border border-[#F97316]/40 bg-[#111C30] shadow-xl shadow-black/35">
                  <img
                    src="/landing/problem-desk.jpg"
                    alt="Overloaded paper khata books, receipts, and calculator illustration"
                    className="aspect-[4/3] w-full object-cover"
                  />
                  <div className="border-t border-[#233452] px-5 py-3.5 text-center text-xs font-semibold text-[#FB923C]">
                    Paper khata books, manual totals &amp; rush-hour pressure
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:col-span-7">
                {PROBLEMS.map((item) => {
                  const Icon = item.icon;
                  const isTeal = item.accent === 'teal';
                  return (
                    <div
                      key={item.title}
                      className="group rounded-2xl border border-[#233452] bg-[#111C30] p-5 transition duration-200 hover:-translate-y-0.5 hover:border-[#14B8A6]/50"
                    >
                      <div
                        className={`flex h-11 w-11 items-center justify-center rounded-xl border ${
                          isTeal
                            ? 'border-[#14B8A6]/40 bg-[#0E333B] text-[#2DD4BF]'
                            : 'border-[#F97316]/40 bg-[#382016] text-[#FB923C]'
                        }`}
                      >
                        <Icon className="h-5 w-5" />
                      </div>
                      <h3 className="mt-4 text-base font-bold text-white">{item.title}</h3>
                      <p className="mt-2 text-sm leading-relaxed text-[#CBD5E1]">{item.desc}</p>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* 3. FEATURES SECTION */}
        <section id="features" className="border-t border-[#233452]/70 bg-[#0B1220] py-20 sm:py-24">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="mx-auto max-w-2xl text-center">
              <span className="inline-flex items-center gap-2 rounded-full border border-[#14B8A6]/40 bg-[#0E333B] px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[#2DD4BF]">
                Features
              </span>
              <h2 className="mt-4 text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
                Everything a modern kirana counter needs — voice-first.
              </h2>
              <p className="mt-3 text-base text-[#CBD5E1]">
                Built as a real, working full-stack application with AI parsing, deterministic
                profit guardrails, and strict per-shop isolation.
              </p>
            </div>

            <div className="mt-12 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {FEATURES.map((feat) => {
                const Icon = feat.icon;
                const isTeal = feat.accent === 'teal';
                return (
                  <article
                    key={feat.title}
                    className="group relative overflow-hidden rounded-3xl border border-[#233452] bg-[#111C30] p-6 transition duration-200 hover:-translate-y-1 hover:border-[#14B8A6]/60 hover:bg-[#15233C]"
                  >
                    <div
                      className={`absolute left-6 right-6 top-0 h-1 rounded-b-full ${
                        isTeal ? 'bg-[#14B8A6]' : 'bg-[#F97316]'
                      }`}
                    />
                    <div
                      className={`mt-2 flex h-12 w-12 items-center justify-center rounded-2xl border ${
                        isTeal
                          ? 'border-[#14B8A6]/40 bg-[#0E333B] text-[#2DD4BF]'
                          : 'border-[#F97316]/40 bg-[#382016] text-[#FB923C]'
                      }`}
                    >
                      <Icon className="h-5 w-5" />
                    </div>
                    <h3 className="mt-5 text-lg font-extrabold text-white">{feat.title}</h3>
                    <p className="mt-2 text-sm leading-relaxed text-[#CBD5E1]">{feat.desc}</p>
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        {/* 4. HOW IT WORKS */}
        <section
          id="how-it-works"
          className="border-t border-[#233452]/70 bg-[#0D1627] py-20 sm:py-24"
        >
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 items-center gap-12 lg:grid-cols-12">
              <div className="lg:col-span-7">
                <span className="inline-flex items-center gap-2 rounded-full border border-[#F97316]/40 bg-[#382016] px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[#FB923C]">
                  How It Works
                </span>
                <h2 className="mt-4 text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
                  From spoken order to synced ledger in 3 simple steps.
                </h2>

                <div className="mt-9 space-y-5">
                  {WORKFLOW_STEPS.map((item, idx) => {
                    const Icon = item.icon;
                    const isTeal = item.accent === 'teal';
                    return (
                      <div key={item.step} className="relative flex gap-4 sm:gap-5">
                        <div className="flex flex-col items-center">
                          <div
                            className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border-2 font-extrabold ${
                              isTeal
                                ? 'border-[#14B8A6] bg-[#0E333B] text-[#2DD4BF]'
                                : 'border-[#F97316] bg-[#382016] text-[#FB923C]'
                            }`}
                          >
                            <Icon className="h-5 w-5" />
                          </div>
                          {idx < WORKFLOW_STEPS.length - 1 && (
                            <div className="my-2 h-full w-0.5 bg-gradient-to-b from-[#14B8A6]/60 to-[#F97316]/40" />
                          )}
                        </div>

                        <div className="flex-1 rounded-2xl border border-[#233452] bg-[#111C30] p-5">
                          <div className="flex items-center gap-2.5">
                            <span
                              className={`text-xs font-extrabold uppercase tracking-wider ${
                                isTeal ? 'text-[#2DD4BF]' : 'text-[#FB923C]'
                              }`}
                            >
                              Step {item.step}
                            </span>
                            <span className="h-1 w-1 rounded-full bg-[#475569]" />
                            <h3 className="text-lg font-extrabold text-white">{item.title}</h3>
                          </div>
                          <p className="mt-1.5 text-sm text-[#CBD5E1]">{item.desc}</p>
                          <div className="mt-3 rounded-xl border border-[#233452] bg-[#0B1220] px-3.5 py-2 font-mono text-xs text-[#94A3B8]">
                            {item.example}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="lg:col-span-5">
                <div className="overflow-hidden rounded-3xl border border-[#14B8A6]/40 bg-[#111C30] shadow-2xl shadow-black/40">
                  <img
                    src="/landing/shopkeeper.jpg"
                    alt="Friendly Indian kirana shopkeeper using DukaanMitra AI on smartphone"
                    className="aspect-square w-full object-cover"
                  />
                  <div className="border-t border-[#233452] px-5 py-4">
                    <div className="text-sm font-bold text-white">
                      Built for everyday counter confidence
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-[#94A3B8]">
                      Shopkeepers stay in full control: every bill draft is editable and every
                      WhatsApp message requires explicit approval before opening WhatsApp.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 5. TECHNOLOGY SECTION */}
        <section id="technology" className="border-t border-[#233452]/70 bg-[#0B1220] py-20 sm:py-24">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="mx-auto max-w-2xl text-center">
              <span className="inline-flex items-center gap-2 rounded-full border border-[#14B8A6]/40 bg-[#0E333B] px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[#2DD4BF]">
                Technology Stack
              </span>
              <h2 className="mt-4 text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
                Modern, secure architecture end to end.
              </h2>
              <p className="mt-3 text-base text-[#CBD5E1]">
                AI API keys and database credentials remain strictly server-side behind FastAPI JWT
                verification and PostgreSQL Row Level Security.
              </p>
            </div>

            <div className="mt-12 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {TECH_STACK.map((tech) => {
                const Icon = tech.icon;
                const isTeal = tech.accent === 'teal';
                return (
                  <div
                    key={tech.name}
                    className="flex items-start gap-4 rounded-2xl border border-[#233452] bg-[#111C30] p-5 transition hover:border-[#14B8A6]/50"
                  >
                    <div
                      className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border ${
                        isTeal
                          ? 'border-[#14B8A6]/40 bg-[#0E333B] text-[#2DD4BF]'
                          : 'border-[#F97316]/40 bg-[#382016] text-[#FB923C]'
                      }`}
                    >
                      <Icon className="h-5 w-5" />
                    </div>
                    <div>
                      <h3 className="text-base font-extrabold text-white">{tech.name}</h3>
                      <p className="mt-1 text-sm text-[#94A3B8]">{tech.role}</p>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="mt-8 flex flex-wrap items-center justify-center gap-x-8 gap-y-3 rounded-2xl border border-[#233452] bg-[#111C30]/80 px-6 py-4 text-xs font-semibold text-[#CBD5E1]">
              <span className="inline-flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-[#14B8A6]" />
                Zero API keys or service-role key in browser
              </span>
              <span className="inline-flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-[#F97316]" />
                33 backend pytest + 69 frontend Vitest tests passing
              </span>
              <span className="inline-flex items-center gap-2">
                <CloudCog className="h-4 w-4 text-[#14B8A6]" />
                Deployed with Vercel + Render + Supabase
              </span>
            </div>
          </div>
        </section>

        {/* 6. CALL TO ACTION */}
        <section className="relative overflow-hidden border-t border-[#233452]/70 py-20 sm:py-28">
          <img
            src="/landing/network-bg.jpg"
            alt=""
            aria-hidden="true"
            className="absolute inset-0 h-full w-full object-cover opacity-55"
          />
          <div className="absolute inset-0 bg-gradient-to-r from-[#0B1220] via-[#0B1220]/85 to-[#0B1220]/70" />

          <div className="relative mx-auto max-w-4xl px-4 text-center sm:px-6 lg:px-8">
            <span className="inline-flex items-center gap-2 rounded-full border border-[#F97316]/40 bg-[#382016]/90 px-3.5 py-1 text-xs font-bold uppercase tracking-wider text-[#FB923C]">
              Ready to try it?
            </span>
            <h2 className="mt-5 text-3xl font-extrabold tracking-tight text-white sm:text-5xl">
              Make your shop smarter with{' '}
              <span className="text-[#2DD4BF]">DukaanMitra AI</span>.
            </h2>
            <p className="mx-auto mt-4 max-w-2xl text-base text-[#CBD5E1] sm:text-lg">
              Create your isolated shop account and explore multilingual voice billing, live credit
              ledgers, payment alerts, and profit-safe smart offers.
            </p>
            <div className="mt-9 flex flex-wrap items-center justify-center gap-4">
              <a
                href={LIVE_APP_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 rounded-2xl bg-gradient-to-r from-[#F97316] to-[#EA580C] px-8 py-4 text-sm font-extrabold text-white shadow-xl shadow-[#F97316]/25 transition hover:from-[#FB923C] hover:to-[#F97316]"
              >
                Open Live App
                <ExternalLink className="h-4 w-4" />
              </a>
              <a
                href={GITHUB_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 rounded-2xl border border-[#233452] bg-[#111C30]/90 px-7 py-4 text-sm font-bold text-[#E2E8F0] transition hover:border-[#14B8A6] hover:text-white"
              >
                <Github className="h-4 w-4" />
                Inspect Source Code
              </a>
            </div>
          </div>
        </section>
      </main>

      {/* 7. FOOTER */}
      <footer className="border-t border-[#233452] bg-[#080E1A] py-10">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-6 px-4 sm:flex-row sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#0E333B] text-[#2DD4BF] ring-1 ring-[#14B8A6]/40">
              <Store className="h-4 w-4" />
            </div>
            <div>
              <div className="text-sm font-extrabold text-white">DukaanMitra AI</div>
              <div className="text-xs text-[#94A3B8]">
                Multilingual AI assistant for neighbourhood kirana shops
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-6 text-xs font-medium text-[#94A3B8]">
            {NAV_LINKS.map((link) => (
              <a key={link.href} href={link.href} className="transition hover:text-[#2DD4BF]">
                {link.label}
              </a>
            ))}
            <a
              href={GITHUB_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 font-semibold text-[#2DD4BF] transition hover:text-[#5EEAD4]"
            >
              <Github className="h-3.5 w-3.5" />
              GitHub Repository
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
};
