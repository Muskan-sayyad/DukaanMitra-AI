import React, { useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  BellRing,
  Edit3,
  Phone,
  Plus,
  Search,
  Trash2,
  UserPlus,
  Volume2,
  X,
} from 'lucide-react';
import { LANG_META } from '../data/translations';
import {
  formatINR,
  getCustomerBalance,
  getCustomerOldestPendingDays,
  getTotalOutstandingCredit,
} from '../store/calculations';
import { useShop } from '../store/ShopContext';
import type { Customer, LangCode } from '../types/domain';
import { findMatchingCustomer, normalizePhone } from '../utils/customerMatcher';

interface CustomersPageProps {
  initialCustomerId?: string | null;
  onJumpToReminders?: (customerId: string) => void;
}

export const CustomersPage: React.FC<CustomersPageProps> = ({
  initialCustomerId,
  onJumpToReminders,
}) => {
  const {
    state,
    lang,
    addCustomer,
    updateCustomer,
    deleteCustomer,
    recordLedgerEntry,
    paymentNotificationHistory,
    replayPaymentNotification,
    clearPaymentNotificationHistory,
    voiceFeedbackEnabled,
  } = useShop();
  const [query, setQuery] = useState('');
  const [filterDueOnly, setFilterDueOnly] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(
    initialCustomerId ?? state.customers[0]?.id ?? null,
  );

  // Add/Edit customer modal
  const [customerModalOpen, setCustomerModalOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [custForm, setCustForm] = useState({
    name: '',
    phone: '',
    preferredLanguage: 'te' as LangCode,
    address: '',
    creditLimit: '3000',
    notes: '',
  });
  const [custError, setCustError] = useState('');
  const [duplicateMatch, setDuplicateMatch] = useState<{
    customer: Customer;
    matchedBy: 'id' | 'phone' | 'name';
  } | null>(null);

  // Record payment/credit form
  const [entryType, setEntryType] = useState<'payment' | 'credit'>('payment');
  const [entryAmount, setEntryAmount] = useState('');
  const [entryMode, setEntryMode] = useState<'cash' | 'upi' | 'bank'>('upi');
  const [entryNote, setEntryNote] = useState('');
  const [entryFeedback, setEntryFeedback] = useState('');
  const [entryError, setEntryError] = useState('');
  // 'settings' uses Shop Settings defaultLanguage; 'customer' uses customer's preferredLanguage.
  const [alertLangChoice, setAlertLangChoice] = useState<'settings' | 'customer' | LangCode>('settings');

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return state.customers
      .map((c) => ({
        customer: c,
        balance: getCustomerBalance(c.id, state.ledger),
        overdueDays: getCustomerOldestPendingDays(c.id, state.ledger),
      }))
      .filter(({ customer, balance }) => {
        if (filterDueOnly && balance <= 0) return false;
        if (!q) return true;
        return (
          customer.name.toLowerCase().includes(q) ||
          customer.phone.includes(q) ||
          (customer.address ?? '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.balance - a.balance);
  }, [state.customers, state.ledger, query, filterDueOnly]);

  const selectedCustomer = state.customers.find((c) => c.id === selectedId) ?? rows[0]?.customer ?? null;
  const selectedBalance = selectedCustomer
    ? getCustomerBalance(selectedCustomer.id, state.ledger)
    : 0;
  const selectedOverdue = selectedCustomer
    ? getCustomerOldestPendingDays(selectedCustomer.id, state.ledger)
    : 0;

  const selectedLedger = useMemo(() => {
    if (!selectedCustomer) return [];
    return state.ledger
      .filter((l) => l.customerId === selectedCustomer.id)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [state.ledger, selectedCustomer]);

  const totalPending = getTotalOutstandingCredit(state.customers, state.ledger);

  const openAddCustomer = () => {
    setEditingCustomer(null);
    setCustForm({
      name: '',
      phone: '',
      preferredLanguage: 'te',
      address: '',
      creditLimit: '3000',
      notes: '',
    });
    setCustError('');
    setDuplicateMatch(null);
    setCustomerModalOpen(true);
  };

  const openEditCustomer = (c: Customer) => {
    setEditingCustomer(c);
    setCustForm({
      name: c.name,
      phone: c.phone,
      preferredLanguage: c.preferredLanguage,
      address: c.address ?? '',
      creditLimit: String(c.creditLimit),
      notes: c.notes ?? '',
    });
    setCustError('');
    setDuplicateMatch(null);
    setCustomerModalOpen(true);
  };

  const handleSaveCustomer = (e: React.FormEvent) => {
    e.preventDefault();
    setDuplicateMatch(null);
    if (!custForm.name.trim()) return setCustError('Customer name is required.');
    const normalizedPhone = normalizePhone(custForm.phone);
    if (!normalizedPhone) return setCustError('Enter a valid 10-digit phone number.');

    const existing = findMatchingCustomer(
      state.customers,
      { name: custForm.name, phone: normalizedPhone },
      editingCustomer ? { excludeId: editingCustomer.id } : undefined,
    );
    if (existing) {
      setDuplicateMatch(existing);
      setCustError(
        `A matching customer already exists (${existing.customer.name}, matched by ${existing.matchedBy}). Duplicate customers cannot be added.`,
      );
      return;
    }

    const limit = Number(custForm.creditLimit);
    const data = {
      name: custForm.name.trim(),
      phone: normalizedPhone,
      preferredLanguage: custForm.preferredLanguage,
      address: custForm.address.trim(),
      creditLimit: Number.isFinite(limit) && limit >= 0 ? limit : 3000,
      notes: custForm.notes.trim(),
    };
    if (editingCustomer) {
      updateCustomer({ ...editingCustomer, ...data });
    } else {
      const created = addCustomer(data);
      setSelectedId(created.id);
    }
    setCustomerModalOpen(false);
  };

  const handleLedgerSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCustomer) return;
    setEntryError('');
    setEntryFeedback('');

    const amt = Number(entryAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setEntryError('Enter a valid amount greater than ₹0.');
      return;
    }

    const result = recordLedgerEntry({
      customerId: selectedCustomer.id,
      entryType,
      amount: amt,
      paymentMode: entryType === 'payment' ? entryMode : undefined,
      note:
        entryNote.trim() ||
        (entryType === 'payment'
          ? `Payment received via ${entryMode.toUpperCase()}`
          : 'Manual credit entry'),
      announcementLanguage:
        alertLangChoice === 'settings' || alertLangChoice === 'customer'
          ? undefined
          : alertLangChoice,
      useCustomerLanguage: alertLangChoice === 'customer',
    });

    if (!result.saved) {
      setEntryError('Could not save this entry. Please check the amount and try again.');
      return;
    }

    setEntryAmount('');
    setEntryNote('');
    setEntryFeedback(
      result.paymentAlert
        ? result.paymentAlert.displayMessage
        : `Added ${formatINR(amt)} credit entry.`,
    );
    window.setTimeout(() => setEntryFeedback(''), 6000);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-[#18221e]">
            Customers &amp; Credit Ledger
          </h1>
          <p className="text-sm text-[#5a6761]">
            Total pending across {state.customers.length} customers:{' '}
            <strong className="text-[#ea580c]">{formatINR(totalPending)}</strong>
          </p>
        </div>
        <button
          type="button"
          onClick={openAddCustomer}
          className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#0f5f51] px-4 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-[#0b4a3f]"
        >
          <UserPlus className="h-4 w-4" />
          Add Customer
        </button>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Customer List */}
        <div className="flex flex-col rounded-2xl border border-[#e4e1d8] bg-white p-4 lg:col-span-5">
          <div className="relative mb-3">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7c8782]" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search name or phone..."
              className="w-full rounded-xl border border-[#e4e1d8] bg-[#faf9f5] py-2 pl-9 pr-3 text-sm outline-none focus:border-[#0f5f51]"
            />
          </div>

          <div className="mb-3 flex items-center gap-2">
            <button
              type="button"
              onClick={() => setFilterDueOnly(false)}
              className={`cursor-pointer rounded-full px-3 py-1 text-xs font-bold ${
                !filterDueOnly ? 'bg-[#0f5f51] text-white' : 'bg-[#f1efe8] text-[#5a6761]'
              }`}
            >
              All ({state.customers.length})
            </button>
            <button
              type="button"
              onClick={() => setFilterDueOnly(true)}
              className={`cursor-pointer rounded-full px-3 py-1 text-xs font-bold ${
                filterDueOnly ? 'bg-[#ea580c] text-white' : 'bg-[#f1efe8] text-[#5a6761]'
              }`}
            >
              Pending Due
            </button>
          </div>

          <div className="max-h-[540px] space-y-2 overflow-y-auto pr-1">
            {rows.map(({ customer, balance, overdueDays }) => {
              const active = selectedCustomer?.id === customer.id;
              return (
                <button
                  key={customer.id}
                  type="button"
                  onClick={() => setSelectedId(customer.id)}
                  className={`flex w-full cursor-pointer items-center justify-between rounded-xl border px-3.5 py-3 text-left transition ${
                    active
                      ? 'border-[#0f5f51] bg-[#e6f2ef]/70'
                      : 'border-[#efede6] bg-[#faf9f5] hover:border-[#0f5f51]/40'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="truncate text-sm font-bold text-[#18221e]">{customer.name}</div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-xs text-[#5a6761]">
                      <Phone className="h-3 w-3" />
                      <span>{customer.phone || 'No phone'}</span>
                      <span>• {LANG_META[customer.preferredLanguage].nativeLabel}</span>
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div
                      className={`text-sm font-extrabold ${
                        balance > 0 ? 'text-[#ea580c]' : 'text-[#0f5f51]'
                      }`}
                    >
                      {balance > 0 ? formatINR(balance) : 'Settled'}
                    </div>
                    {balance > 0 && overdueDays > 0 && (
                      <div className="text-[10px] font-semibold text-[#c2410c]">
                        {overdueDays}d due
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
            {rows.length === 0 && (
              <p className="py-10 text-center text-sm text-[#5a6761]">No customers found.</p>
            )}
          </div>
        </div>

        {/* Selected Customer Ledger Detail */}
        <div className="space-y-4 lg:col-span-7">
          {!selectedCustomer ? (
            <div className="rounded-2xl border border-[#e4e1d8] bg-white p-10 text-center text-sm text-[#5a6761]">
              Select a customer to view their credit and payment ledger.
            </div>
          ) : (
            <>
              <div className="rounded-2xl border border-[#e4e1d8] bg-white p-5">
                <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-xl font-extrabold text-[#18221e]">
                        {selectedCustomer.name}
                      </h2>
                      <span className="rounded-full bg-[#f1efe8] px-2.5 py-0.5 text-[11px] font-bold text-[#394540]">
                        {LANG_META[selectedCustomer.preferredLanguage].nativeLabel}
                      </span>
                    </div>
                    <p className="mt-1 text-sm text-[#5a6761]">
                      {selectedCustomer.phone ? `+91 ${selectedCustomer.phone}` : 'No phone added'}
                      {selectedCustomer.address ? ` • ${selectedCustomer.address}` : ''}
                    </p>
                    {selectedCustomer.notes && (
                      <p className="mt-1 text-xs italic text-[#5a6761]">{selectedCustomer.notes}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    {selectedBalance > 0 && onJumpToReminders && (
                      <button
                        type="button"
                        onClick={() => onJumpToReminders(selectedCustomer.id)}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[#fff2e8] px-3 py-2 text-xs font-bold text-[#c2410c] hover:bg-[#ffe4cf]"
                      >
                        <BellRing className="h-3.5 w-3.5" />
                        Remind
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openEditCustomer(selectedCustomer)}
                      className="cursor-pointer rounded-xl border border-[#e4e1d8] p-2 text-[#5a6761] hover:bg-[#f6f5f0]"
                      title="Edit customer"
                    >
                      <Edit3 className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (
                          confirm(
                            `Delete ${selectedCustomer.name} and their ledger records?`,
                          )
                        ) {
                          deleteCustomer(selectedCustomer.id);
                          setSelectedId(null);
                        }
                      }}
                      className="cursor-pointer rounded-xl border border-[#e4e1d8] p-2 text-[#5a6761] hover:bg-rose-50 hover:text-rose-600"
                      title="Delete customer"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {/* Balance Bar */}
                <div className="mt-4 grid grid-cols-2 gap-3 rounded-2xl bg-[#faf9f5] p-4 sm:grid-cols-3">
                  <div>
                    <div className="text-[11px] font-semibold uppercase text-[#5a6761]">
                      Outstanding Balance
                    </div>
                    <div
                      className={`mt-0.5 text-2xl font-extrabold ${
                        selectedBalance > 0 ? 'text-[#ea580c]' : 'text-[#0f5f51]'
                      }`}
                    >
                      {formatINR(selectedBalance)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-semibold uppercase text-[#5a6761]">
                      Credit Limit
                    </div>
                    <div className="mt-0.5 text-lg font-bold text-[#18221e]">
                      {formatINR(selectedCustomer.creditLimit)}
                    </div>
                  </div>
                  <div className="col-span-2 sm:col-span-1">
                    <div className="text-[11px] font-semibold uppercase text-[#5a6761]">
                      Oldest Unpaid
                    </div>
                    <div className="mt-0.5 text-lg font-bold text-[#18221e]">
                      {selectedBalance > 0 ? `${selectedOverdue} days` : 'None'}
                    </div>
                  </div>
                </div>

                {/* Quick Record Payment / Credit */}
                <form onSubmit={handleLedgerSubmit} className="mt-4 space-y-3 border-t border-[#efede6] pt-4">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setEntryType('payment')}
                      className={`cursor-pointer rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                        entryType === 'payment'
                          ? 'bg-[#0f5f51] text-white'
                          : 'bg-[#f1efe8] text-[#5a6761]'
                      }`}
                    >
                      + Payment Received
                    </button>
                    <button
                      type="button"
                      onClick={() => setEntryType('credit')}
                      className={`cursor-pointer rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                        entryType === 'credit'
                          ? 'bg-[#ea580c] text-white'
                          : 'bg-[#f1efe8] text-[#5a6761]'
                      }`}
                    >
                      + Add Credit
                    </button>
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
                    <input
                      type="number"
                      step="0.01"
                      min="1"
                      value={entryAmount}
                      onChange={(e) => setEntryAmount(e.target.value)}
                      placeholder="Amount (₹)"
                      className="rounded-xl border border-[#e4e1d8] px-3 py-2 text-sm font-semibold outline-none focus:border-[#0f5f51] sm:col-span-3"
                    />
                    {entryType === 'payment' && (
                      <select
                        value={entryMode}
                        onChange={(e) => setEntryMode(e.target.value as 'cash' | 'upi' | 'bank')}
                        className="rounded-xl border border-[#e4e1d8] px-3 py-2 text-sm outline-none focus:border-[#0f5f51] sm:col-span-2"
                      >
                        <option value="upi">UPI</option>
                        <option value="cash">Cash</option>
                        <option value="bank">Bank</option>
                      </select>
                    )}
                    <input
                      value={entryNote}
                      onChange={(e) => setEntryNote(e.target.value)}
                      placeholder="Optional note..."
                      className={`rounded-xl border border-[#e4e1d8] px-3 py-2 text-sm outline-none focus:border-[#0f5f51] ${
                        entryType === 'payment' ? 'sm:col-span-4' : 'sm:col-span-6'
                      }`}
                    />
                    <button
                      type="submit"
                      className={`inline-flex cursor-pointer items-center justify-center gap-1 rounded-xl px-4 py-2 text-sm font-bold text-white sm:col-span-3 ${
                        entryType === 'payment'
                          ? 'bg-[#0f5f51] hover:bg-[#0b4a3f]'
                          : 'bg-[#ea580c] hover:bg-[#c2410c]'
                      }`}
                    >
                      <Plus className="h-4 w-4" />
                      Save
                    </button>
                  </div>
                  {entryType === 'payment' && (
                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold text-[#5a6761]">
                      <Volume2 className="h-3.5 w-3.5 text-[#0f5f51]" />
                      <label htmlFor="payment-alert-lang">Voice Alert Language:</label>
                      <select
                        id="payment-alert-lang"
                        value={alertLangChoice}
                        onChange={(e) =>
                          setAlertLangChoice(
                            e.target.value as 'settings' | 'customer' | LangCode,
                          )
                        }
                        className="rounded-lg border border-[#e4e1d8] bg-[#faf9f5] px-2 py-1 text-[11px] font-bold text-[#18221e] outline-none focus:border-[#0f5f51]"
                      >
                        <option value="settings">
                          Settings Default ({LANG_META[lang].nativeLabel})
                        </option>
                        <option value="customer">
                          Customer Preferred ({LANG_META[selectedCustomer.preferredLanguage].nativeLabel})
                        </option>
                        <option value="en">English</option>
                        <option value="hi">हिन्दी (Hindi)</option>
                        <option value="te">తెలుగు (Telugu)</option>
                      </select>
                    </div>
                  )}
                  {entryError && (
                    <div className="text-xs font-bold text-rose-600">{entryError}</div>
                  )}
                  {entryFeedback && (
                    <div className="text-xs font-bold text-[#0f5f51]">{entryFeedback}</div>
                  )}
                </form>
              </div>

              {/* Ledger History */}
              <div className="rounded-2xl border border-[#e4e1d8] bg-white p-5">
                <h3 className="mb-3 text-sm font-extrabold uppercase tracking-wide text-[#5a6761]">
                  Transaction History ({selectedLedger.length})
                </h3>
                {selectedLedger.length === 0 ? (
                  <p className="py-6 text-center text-sm text-[#5a6761]">
                    No credit or payment transactions yet.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {selectedLedger.map((entry) => {
                      const isCredit = entry.type === 'credit';
                      return (
                        <div
                          key={entry.id}
                          className="flex items-center justify-between rounded-xl border border-[#efede6] px-3.5 py-2.5"
                        >
                          <div className="flex items-center gap-3">
                            <div
                              className={`flex h-9 w-9 items-center justify-center rounded-xl ${
                                isCredit
                                  ? 'bg-[#fff2e8] text-[#ea580c]'
                                  : 'bg-[#e6f2ef] text-[#0f5f51]'
                              }`}
                            >
                              {isCredit ? (
                                <ArrowUpRight className="h-4 w-4" />
                              ) : (
                                <ArrowDownLeft className="h-4 w-4" />
                              )}
                            </div>
                            <div>
                              <div className="text-sm font-semibold text-[#18221e]">
                                {entry.note}
                              </div>
                              <div className="text-[11px] text-[#5a6761]">
                                {new Date(entry.createdAt).toLocaleString('en-IN', {
                                  day: 'numeric',
                                  month: 'short',
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                                {entry.paymentMode ? ` • ${entry.paymentMode.toUpperCase()}` : ''}
                              </div>
                            </div>
                          </div>
                          <div
                            className={`text-sm font-extrabold ${
                              isCredit ? 'text-[#ea580c]' : 'text-[#0f5f51]'
                            }`}
                          >
                            {isCredit ? '+' : '−'}
                            {formatINR(entry.amount)}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
              {/* Session Payment Notification History */}
              {paymentNotificationHistory.length > 0 && (
                <div className="rounded-2xl border border-[#e4e1d8] bg-white p-5">
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <h3 className="text-sm font-extrabold uppercase tracking-wide text-[#5a6761]">
                      Payment Confirmations ({paymentNotificationHistory.length})
                    </h3>
                    <button
                      type="button"
                      onClick={clearPaymentNotificationHistory}
                      className="cursor-pointer text-[11px] font-semibold text-[#5a6761] hover:text-rose-600"
                    >
                      Clear
                    </button>
                  </div>
                  <div className="space-y-2">
                    {paymentNotificationHistory.slice(0, 6).map((alert) => (
                      <div
                        key={alert.id}
                        className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
                          alert.kind === 'partial'
                            ? 'border-amber-200 bg-amber-50/60'
                            : 'border-emerald-200 bg-[#e6f2ef]/50'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="font-bold text-[#18221e]">{alert.displayMessage}</div>
                          <div className="mt-0.5 text-[11px] text-[#5a6761]">
                            {new Date(alert.createdAt).toLocaleTimeString('en-IN', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                            {alert.paymentMode ? ` • ${alert.paymentMode.toUpperCase()}` : ''}
                          </div>
                        </div>
                        {voiceFeedbackEnabled && (
                          <button
                            type="button"
                            onClick={() => replayPaymentNotification(alert)}
                            className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-[#e4e1d8] bg-white px-2.5 py-1 text-[11px] font-bold text-[#0b4a3f] hover:bg-[#e6f2ef]"
                          >
                            <Volume2 className="h-3 w-3" />
                            Replay
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Add/Edit Customer Modal */}
      {customerModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
          onClick={() => setCustomerModalOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-3xl bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-extrabold text-[#18221e]">
                {editingCustomer ? 'Edit Customer' : 'Add New Customer'}
              </h2>
              <button
                type="button"
                onClick={() => setCustomerModalOpen(false)}
                className="cursor-pointer rounded-full p-1.5 text-[#5a6761] hover:bg-[#f1efe8]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleSaveCustomer} className="space-y-3.5">
              {custError && (
                <div className="space-y-2 rounded-xl bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                  <div>{custError}</div>
                  {duplicateMatch && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedId(duplicateMatch.customer.id);
                        setDuplicateMatch(null);
                        setCustError('');
                        setCustomerModalOpen(false);
                      }}
                      className="cursor-pointer rounded-lg bg-[#0f5f51] px-3 py-1.5 text-[11px] font-bold text-white hover:bg-[#0b4a3f]"
                    >
                      Open Existing Record: {duplicateMatch.customer.name}
                    </button>
                  )}
                </div>
              )}
              <div>
                <label className="mb-1 block text-xs font-bold text-[#394540]">Full Name *</label>
                <input
                  value={custForm.name}
                  onChange={(e) => setCustForm({ ...custForm, name: e.target.value })}
                  placeholder="e.g. Suresh Reddy"
                  className="w-full rounded-xl border border-[#e4e1d8] px-3 py-2 text-sm outline-none focus:border-[#0f5f51]"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-bold text-[#394540]">
                    Phone Number *
                  </label>
                  <input
                    value={custForm.phone}
                    onChange={(e) => setCustForm({ ...custForm, phone: e.target.value })}
                    placeholder="9848012345"
                    className="w-full rounded-xl border border-[#e4e1d8] px-3 py-2 text-sm outline-none focus:border-[#0f5f51]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-[#394540]">
                    Preferred Language
                  </label>
                  <select
                    value={custForm.preferredLanguage}
                    onChange={(e) =>
                      setCustForm({ ...custForm, preferredLanguage: e.target.value as LangCode })
                    }
                    className="w-full rounded-xl border border-[#e4e1d8] px-3 py-2 text-sm outline-none focus:border-[#0f5f51]"
                  >
                    <option value="te">Telugu (తెలుగు)</option>
                    <option value="hi">Hindi (हिन्दी)</option>
                    <option value="en">English</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-bold text-[#394540]">
                    Credit Limit (₹)
                  </label>
                  <input
                    type="number"
                    value={custForm.creditLimit}
                    onChange={(e) => setCustForm({ ...custForm, creditLimit: e.target.value })}
                    className="w-full rounded-xl border border-[#e4e1d8] px-3 py-2 text-sm outline-none focus:border-[#0f5f51]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-[#394540]">Address</label>
                  <input
                    value={custForm.address}
                    onChange={(e) => setCustForm({ ...custForm, address: e.target.value })}
                    placeholder="Lane / Flat"
                    className="w-full rounded-xl border border-[#e4e1d8] px-3 py-2 text-sm outline-none focus:border-[#0f5f51]"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#394540]">Notes</label>
                <input
                  value={custForm.notes}
                  onChange={(e) => setCustForm({ ...custForm, notes: e.target.value })}
                  placeholder="Optional payment note"
                  className="w-full rounded-xl border border-[#e4e1d8] px-3 py-2 text-sm outline-none focus:border-[#0f5f51]"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCustomerModalOpen(false)}
                  className="cursor-pointer rounded-xl border border-[#e4e1d8] px-4 py-2 text-sm font-semibold text-[#5a6761]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="cursor-pointer rounded-xl bg-[#0f5f51] px-5 py-2 text-sm font-bold text-white hover:bg-[#0b4a3f]"
                >
                  {editingCustomer ? 'Save Changes' : 'Add Customer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
