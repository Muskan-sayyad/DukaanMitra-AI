import type { Bill, BillItem, Customer, LedgerEntry, Product, ShopState } from '../types/domain';

export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function formatINR(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: safe % 1 === 0 ? 0 : 2,
  }).format(safe);
}

export function getProductMarginRs(product: Pick<Product, 'costPrice' | 'sellingPrice'>): number {
  return roundMoney(product.sellingPrice - product.costPrice);
}

export function getProductMarginPct(product: Pick<Product, 'costPrice' | 'sellingPrice'>): number {
  if (product.sellingPrice <= 0) return 0;
  return roundMoney(((product.sellingPrice - product.costPrice) / product.sellingPrice) * 100);
}

export function buildBillItems(
  selections: Array<{ product: Product; quantity: number }>,
): BillItem[] {
  return selections
    .filter((s) => s.quantity > 0)
    .map(({ product, quantity }) => {
      const qty = roundMoney(quantity);
      const lineTotal = roundMoney(product.sellingPrice * qty);
      const lineCost = roundMoney(product.costPrice * qty);
      return {
        productId: product.id,
        productName: product.name,
        unit: product.unit,
        quantity: qty,
        unitCost: product.costPrice,
        unitPrice: product.sellingPrice,
        lineTotal,
        lineProfit: roundMoney(lineTotal - lineCost),
      };
    });
}

/**
 * Customer outstanding balance is ALWAYS derived from ledger entries:
 *   balance = sum(credit entries) - sum(payment entries)
 * This guarantees balances can never drift out of sync with history.
 */
export function getCustomerBalance(customerId: string, ledger: LedgerEntry[]): number {
  const total = ledger.reduce((sum, entry) => {
    if (entry.customerId !== customerId) return sum;
    return entry.type === 'credit' ? sum + entry.amount : sum - entry.amount;
  }, 0);
  return roundMoney(Math.max(0, total));
}

export function getCustomerOldestPendingDays(customerId: string, ledger: LedgerEntry[]): number {
  const entries = ledger
    .filter((e) => e.customerId === customerId)
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

  let remainingPaid = entries
    .filter((e) => e.type === 'payment')
    .reduce((sum, e) => sum + e.amount, 0);

  for (const entry of entries) {
    if (entry.type !== 'credit') continue;
    if (remainingPaid >= entry.amount) {
      remainingPaid -= entry.amount;
    } else {
      const diffMs = Date.now() - new Date(entry.createdAt).getTime();
      return Math.max(0, Math.floor(diffMs / (1000 * 60 * 60 * 24)));
    }
  }
  return 0;
}

export function getTotalOutstandingCredit(customers: Customer[], ledger: LedgerEntry[]): number {
  const sum = customers.reduce((acc, c) => acc + getCustomerBalance(c.id, ledger), 0);
  return roundMoney(sum);
}

export function isSameLocalDay(isoDate: string, target: Date = new Date()): boolean {
  const d = new Date(isoDate);
  return (
    d.getFullYear() === target.getFullYear() &&
    d.getMonth() === target.getMonth() &&
    d.getDate() === target.getDate()
  );
}

export function getDailySalesSeries(
  bills: Bill[],
  days = 7,
): Array<{ label: string; sales: number; profit: number }> {
  const result: Array<{ label: string; sales: number; profit: number }> = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const dayBills = bills.filter((b) => isSameLocalDay(b.createdAt, d));
    result.push({
      label: d.toLocaleDateString('en-IN', { weekday: 'short' }),
      sales: roundMoney(dayBills.reduce((s, b) => s + b.total, 0)),
      profit: roundMoney(dayBills.reduce((s, b) => s + b.totalProfit, 0)),
    });
  }
  return result;
}

export function getLowStockProducts(products: Product[]): Product[] {
  return products
    .filter((p) => p.stock <= p.lowStockThreshold)
    .sort((a, b) => a.stock - b.stock);
}

/**
 * Builds a compact, accurate JSON snapshot of the live shop records
 * sent to the Gemini Ask-Your-Shop endpoint so AI answers stay grounded in facts.
 */
export function buildShopContextForAI(state: ShopState) {
  const customerBalances = state.customers.map((c) => ({
    name: c.name,
    phone: c.phone,
    preferredLanguage: c.preferredLanguage,
    pendingBalance: getCustomerBalance(c.id, state.ledger),
    overdueDays: getCustomerOldestPendingDays(c.id, state.ledger),
    creditLimit: c.creditLimit,
  }));

  const totalRevenue = roundMoney(state.bills.reduce((s, b) => s + b.total, 0));
  const totalProfit = roundMoney(state.bills.reduce((s, b) => s + b.totalProfit, 0));
  const todayBills = state.bills.filter((b) => isSameLocalDay(b.createdAt));
  const todaySales = roundMoney(todayBills.reduce((s, b) => s + b.total, 0));
  const todayProfit = roundMoney(todayBills.reduce((s, b) => s + b.totalProfit, 0));
  const totalPendingCredit = getTotalOutstandingCredit(state.customers, state.ledger);
  const totalPaymentsCollected = roundMoney(
    state.ledger.filter((e) => e.type === 'payment').reduce((s, e) => s + e.amount, 0),
  );

  // Aggregate item sales from real bills
  const itemAgg = new Map<string, { name: string; qty: number; revenue: number; profit: number }>();
  for (const bill of state.bills) {
    for (const item of bill.items) {
      const prev = itemAgg.get(item.productId) ?? {
        name: item.productName,
        qty: 0,
        revenue: 0,
        profit: 0,
      };
      prev.qty = roundMoney(prev.qty + item.quantity);
      prev.revenue = roundMoney(prev.revenue + item.lineTotal);
      prev.profit = roundMoney(prev.profit + item.lineProfit);
      itemAgg.set(item.productId, prev);
    }
  }

  const topItemsByRevenue = [...itemAgg.values()]
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 6);

  const productsSummary = state.products.map((p) => ({
    name: p.name,
    category: p.category,
    unit: p.unit,
    costPrice: p.costPrice,
    sellingPrice: p.sellingPrice,
    marginPct: getProductMarginPct(p),
    stock: p.stock,
    lowStockThreshold: p.lowStockThreshold,
    unitsSold30d: p.unitsSold30d,
  }));

  const recentBills = [...state.bills]
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, 10)
    .map((b) => ({
      billNumber: b.billNumber,
      customer: b.customerName,
      date: b.createdAt.slice(0, 10),
      total: b.total,
      profit: b.totalProfit,
      paymentMode: b.paymentMode,
      creditAmount: b.creditAmount,
      items: b.items.map((i) => `${i.productName} x${i.quantity}`),
    }));

  return {
    shopName: state.settings.shopName,
    currency: 'INR (₹)',
    summary: {
      totalBills: state.bills.length,
      totalRevenue,
      totalProfit,
      averageBillValue: state.bills.length > 0 ? roundMoney(totalRevenue / state.bills.length) : 0,
      todaySales,
      todayProfit,
      totalPendingCredit,
      totalPaymentsCollected,
      lowStockCount: getLowStockProducts(state.products).length,
    },
    customerBalances: customerBalances.sort((a, b) => b.pendingBalance - a.pendingBalance),
    topItemsByRevenue,
    lowStockItems: getLowStockProducts(state.products).map((p) => ({
      name: p.name,
      stock: p.stock,
      unit: p.unit,
      threshold: p.lowStockThreshold,
    })),
    inventory: productsSummary,
    recentBills,
  };
}
