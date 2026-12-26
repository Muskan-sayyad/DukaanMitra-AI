import React from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BellRing,
  Bot,
  IndianRupee,
  Mic,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { StatCard } from '../components/StatCard';
import { TRANSLATIONS } from '../data/translations';
import {
  formatINR,
  getCustomerBalance,
  getCustomerOldestPendingDays,
  getDailySalesSeries,
  getLowStockProducts,
  getTotalOutstandingCredit,
  isSameLocalDay,
} from '../store/calculations';
import { useShop } from '../store/ShopContext';
import type { AppPage } from '../types/domain';
import { getConnectivityState } from '../utils/connectivity';

interface DashboardPageProps {
  onNavigate: (page: AppPage) => void;
  onOpenCustomer?: (customerId: string) => void;
}

export const DashboardPage: React.FC<DashboardPageProps> = ({ onNavigate, onOpenCustomer }) => {
  const { state, lang, isOnline, aiHealth, aiChecking } = useShop();
  const connectivity = getConnectivityState({ isOnline, checking: aiChecking, aiHealth });
  const t = TRANSLATIONS[lang];

  const todayBills = state.bills.filter((b) => isSameLocalDay(b.createdAt));
  const todaySales = todayBills.reduce((s, b) => s + b.total, 0);
  const todayProfit = todayBills.reduce((s, b) => s + b.totalProfit, 0);
  const pendingCredit = getTotalOutstandingCredit(state.customers, state.ledger);
  const lowStock = getLowStockProducts(state.products);
  const salesSeries = getDailySalesSeries(state.bills, 7);

  const customersWithBalance = state.customers
    .map((c) => ({
      customer: c,
      balance: getCustomerBalance(c.id, state.ledger),
      overdueDays: getCustomerOldestPendingDays(c.id, state.ledger),
    }))
    .filter((row) => row.balance > 0)
    .sort((a, b) => b.balance - a.balance)
    .slice(0, 5);

  const recentBills = [...state.bills]
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, 5);

  const profitPct = todaySales > 0 ? Math.round((todayProfit / todaySales) * 100) : 0;

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="flex flex-col gap-4 rounded-3xl bg-gradient-to-br from-[#0b4a3f] via-[#0f5f51] to-[#147463] p-5 text-white shadow-sm sm:flex-row sm:items-center sm:justify-between sm:p-7">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-emerald-100/90">
            {state.settings.shopName}
          </p>
          <h1 className="mt-1 text-2xl font-extrabold tracking-tight sm:text-3xl">
            {t.dashboard.greeting}, {state.settings.ownerName.split(' ')[0]}
          </h1>
          <p className="mt-1.5 text-sm text-emerald-50/90">{t.dashboard.subtitle}</p>
        </div>

        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            onClick={() => onNavigate('voice-bill')}
            className="inline-flex cursor-pointer items-center gap-2 rounded-2xl bg-[#ea580c] px-5 py-3 text-sm font-bold text-white shadow-md transition hover:bg-[#d94d07]"
          >
            <Mic className="h-4 w-4" />
            {t.dashboard.newVoiceBill}
          </button>
          <button
            type="button"
            onClick={() => onNavigate('ask-ai')}
            className="inline-flex cursor-pointer items-center gap-2 rounded-2xl bg-white/15 px-4 py-3 text-sm font-semibold text-white backdrop-blur transition hover:bg-white/25"
          >
            <Bot className="h-4 w-4" />
            {t.dashboard.askAssistant}
          </button>
        </div>
      </div>

      {/* Helpful setup callout only when online and backend/Gemini isn't available */}
      {connectivity === 'unavailable' && (
        <div className="flex flex-col justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 sm:flex-row sm:items-center">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
            <div>
              <div className="text-sm font-bold text-amber-900">
                {aiHealth && !aiHealth.aiConfigured
                  ? 'Add your Gemini API key in server/.env to unlock live AI'
                  : aiHealth && aiHealth.aiConfigured && !aiHealth.geminiReachable
                    ? 'Gemini API is currently unreachable from the backend'
                    : 'Local FastAPI AI proxy is not reachable'}
              </div>
              <p className="mt-0.5 text-xs text-amber-800">
                Inventory, manual billing, customer ledgers, and WhatsApp templates work right now.
                {aiHealth?.statusMessage ? ` (${aiHealth.statusMessage})` : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('settings')}
            className="shrink-0 cursor-pointer rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-amber-700"
          >
            Setup Guide
          </button>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <StatCard
          label={t.dashboard.todaySales}
          value={formatINR(todaySales)}
          subtitle={`${todayBills.length} bills today`}
          icon={<IndianRupee className="h-5 w-5" />}
          tone="emerald"
        />
        <StatCard
          label={t.dashboard.todayProfit}
          value={formatINR(todayProfit)}
          subtitle={todaySales > 0 ? `${profitPct}% net margin` : 'Create a bill to track'}
          icon={<TrendingUp className="h-5 w-5" />}
          tone="emerald"
        />
        <StatCard
          label={t.dashboard.pendingCredit}
          value={formatINR(pendingCredit)}
          subtitle={`${customersWithBalance.length} customers due`}
          icon={<Wallet className="h-5 w-5" />}
          tone="saffron"
          onClick={() => onNavigate('customers')}
        />
        <StatCard
          label={t.dashboard.lowStock}
          value={String(lowStock.length)}
          subtitle={lowStock.length > 0 ? lowStock[0].name : 'All items stocked'}
          icon={<AlertTriangle className="h-5 w-5" />}
          tone="amber"
          onClick={() => onNavigate('inventory')}
        />
      </div>

      {/* Quick Actions Strip */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {[
          {
            label: t.dashboard.newVoiceBill,
            desc: 'TE / HI / EN voice',
            icon: <Mic className="h-4 w-4" />,
            page: 'voice-bill' as AppPage,
            cls: 'bg-[#fff2e8] text-[#c2410c] border-[#f9d7be]',
          },
          {
            label: t.dashboard.recordPayment,
            desc: 'Update customer khata',
            icon: <Users className="h-4 w-4" />,
            page: 'customers' as AppPage,
            cls: 'bg-white text-[#18221e] border-[#e4e1d8]',
          },
          {
            label: t.dashboard.sendReminders,
            desc: 'WhatsApp ready',
            icon: <BellRing className="h-4 w-4" />,
            page: 'reminders' as AppPage,
            cls: 'bg-white text-[#18221e] border-[#e4e1d8]',
          },
          {
            label: t.nav.offers,
            desc: 'Margin-safe combos',
            icon: <TrendingUp className="h-4 w-4" />,
            page: 'offers' as AppPage,
            cls: 'bg-white text-[#18221e] border-[#e4e1d8]',
          },
        ].map((item) => (
          <button
            key={item.label}
            type="button"
            onClick={() => onNavigate(item.page)}
            className={`flex cursor-pointer items-center gap-3 rounded-2xl border p-3.5 text-left transition hover:shadow-sm ${item.cls}`}
          >
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-black/5">
              {item.icon}
            </div>
            <div className="min-w-0">
              <div className="truncate text-xs font-bold sm:text-sm">{item.label}</div>
              <div className="truncate text-[11px] opacity-75">{item.desc}</div>
            </div>
          </button>
        ))}
      </div>

      {/* Main Analytics + Top Pending Balances */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <div className="rounded-2xl border border-[#e4e1d8] bg-white p-5 lg:col-span-2">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-base font-bold text-[#18221e]">{t.dashboard.salesTrend}</h2>
            <span className="text-xs font-medium text-[#5a6761]">Last 7 days (₹)</span>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={salesSeries} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#eceae2" />
                <XAxis dataKey="label" tick={{ fill: '#5a6761', fontSize: 12 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: '#5a6761', fontSize: 12 }} axisLine={false} tickLine={false} />
                <Tooltip
                  formatter={(value: number) => formatINR(value)}
                  contentStyle={{
                    borderRadius: '12px',
                    border: '1px solid #e4e1d8',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="sales" name="Sales" fill="#0f5f51" radius={[6, 6, 0, 0]} />
                <Bar dataKey="profit" name="Profit" fill="#ea580c" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="flex flex-col rounded-2xl border border-[#e4e1d8] bg-white p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-base font-bold text-[#18221e]">{t.dashboard.topBalances}</h2>
            <button
              type="button"
              onClick={() => onNavigate('reminders')}
              className="inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-[#0f5f51] hover:underline"
            >
              {t.dashboard.viewAll}
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {customersWithBalance.length === 0 ? (
            <p className="py-8 text-center text-sm text-[#5a6761]">All customer accounts are settled.</p>
          ) : (
            <div className="space-y-2.5">
              {customersWithBalance.map(({ customer, balance, overdueDays }) => (
                <button
                  key={customer.id}
                  type="button"
                  onClick={() => {
                    if (onOpenCustomer) {
                      onOpenCustomer(customer.id);
                    } else {
                      onNavigate('customers');
                    }
                  }}
                  className="flex w-full cursor-pointer items-center justify-between rounded-xl border border-[#efede6] bg-[#faf9f5] px-3.5 py-2.5 text-left transition hover:border-[#0f5f51]/40"
                >
                  <div className="min-w-0">
                    <div className="truncate text-sm font-bold text-[#18221e]">{customer.name}</div>
                    <div className="text-[11px] text-[#5a6761]">
                      {overdueDays > 0 ? `${overdueDays} days pending` : 'Due today'} •{' '}
                      {customer.preferredLanguage.toUpperCase()}
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="text-sm font-extrabold text-[#ea580c]">{formatINR(balance)}</div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Recent Bills Table */}
      <div className="rounded-2xl border border-[#e4e1d8] bg-white p-5">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-bold text-[#18221e]">{t.dashboard.recentBills}</h2>
          <button
            type="button"
            onClick={() => onNavigate('voice-bill')}
            className="cursor-pointer text-xs font-semibold text-[#0f5f51] hover:underline"
          >
            + {t.dashboard.newVoiceBill}
          </button>
        </div>

        {recentBills.length === 0 ? (
          <p className="py-8 text-center text-sm text-[#5a6761]">{t.dashboard.noBillsYet}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[540px] text-left text-sm">
              <thead>
                <tr className="border-b border-[#efede6] text-[11px] font-semibold uppercase tracking-wide text-[#5a6761]">
                  <th className="pb-2.5">Bill #</th>
                  <th className="pb-2.5">{t.common.customer}</th>
                  <th className="pb-2.5">Source</th>
                  <th className="pb-2.5">Mode</th>
                  <th className="pb-2.5 text-right">{t.common.total}</th>
                  <th className="pb-2.5 text-right">{t.common.profit}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f2f0e9]">
                {recentBills.map((bill) => (
                  <tr key={bill.id} className="hover:bg-[#faf9f5]">
                    <td className="py-3 font-mono text-xs font-semibold text-[#0b4a3f]">
                      {bill.billNumber}
                    </td>
                    <td className="py-3">
                      <div className="font-semibold text-[#18221e]">{bill.customerName}</div>
                      <div className="text-[11px] text-[#5a6761]">
                        {bill.items.length} {t.common.items} •{' '}
                        {new Date(bill.createdAt).toLocaleDateString('en-IN', {
                          day: 'numeric',
                          month: 'short',
                        })}
                      </div>
                    </td>
                    <td className="py-3">
                      <span className="rounded-full bg-[#f1efe8] px-2 py-0.5 text-[11px] font-semibold uppercase text-[#5a6761]">
                        {bill.source === 'ai_text' ? 'AI Text' : bill.source}
                      </span>
                    </td>
                    <td className="py-3">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase ${
                          bill.creditAmount > 0
                            ? 'bg-[#fff2e8] text-[#c2410c]'
                            : 'bg-[#e6f2ef] text-[#0b4a3f]'
                        }`}
                      >
                        {bill.paymentMode}
                      </span>
                    </td>
                    <td className="py-3 text-right font-bold text-[#18221e]">
                      {formatINR(bill.total)}
                    </td>
                    <td className="py-3 text-right font-semibold text-[#0f5f51]">
                      {formatINR(bill.totalProfit)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
