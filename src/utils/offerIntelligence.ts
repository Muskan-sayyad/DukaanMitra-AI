import {
  getCustomerBalance,
  getCustomerOldestPendingDays,
  roundMoney,
} from '../store/calculations';
import type { CustomerOfferSummary, Product, ShopState } from '../types/domain';
import { normalizePhone } from './customerMatcher';

/**
 * Computes privacy-minimal customer summaries purely from local shop records
 * (customers, bills, ledger). Phone numbers, addresses, and notes are NEVER
 * included so unnecessary PII is not sent to Gemini.
 */
export function buildCustomerOfferSummaries(state: ShopState): CustomerOfferSummary[] {
  if (!state.customers.length) return [];

  return state.customers
    .map((customer) => {
      const customerBills = state.bills.filter((b) => b.customerId === customer.id);
      const totalSpending = roundMoney(customerBills.reduce((sum, b) => sum + b.total, 0));
      const purchaseCount = customerBills.length;

      let lastPurchaseDate: string | null = null;
      const productAgg = new Map<
        string,
        { productId: string; productName: string; totalQty: number; purchaseCount: number }
      >();

      for (const bill of customerBills) {
        if (
          !lastPurchaseDate ||
          new Date(bill.createdAt).getTime() > new Date(lastPurchaseDate).getTime()
        ) {
          lastPurchaseDate = bill.createdAt;
        }
        const seenInBill = new Set<string>();
        for (const item of bill.items) {
          const prev = productAgg.get(item.productId) ?? {
            productId: item.productId,
            productName: item.productName,
            totalQty: 0,
            purchaseCount: 0,
          };
          prev.totalQty = roundMoney(prev.totalQty + item.quantity);
          if (!seenInBill.has(item.productId)) {
            prev.purchaseCount += 1;
            seenInBill.add(item.productId);
          }
          productAgg.set(item.productId, prev);
        }
      }

      const frequentlyPurchasedProducts = [...productAgg.values()]
        .sort((a, b) => b.purchaseCount - a.purchaseCount || b.totalQty - a.totalQty)
        .slice(0, 4);

      return {
        id: customer.id,
        name: customer.name,
        preferredLanguage: customer.preferredLanguage,
        outstandingBalance: getCustomerBalance(customer.id, state.ledger),
        overdueDays: getCustomerOldestPendingDays(customer.id, state.ledger),
        totalSpending,
        purchaseCount,
        lastPurchaseDate: lastPurchaseDate ? lastPurchaseDate.slice(0, 10) : null,
        frequentlyPurchasedProducts,
        hasPhone: normalizePhone(customer.phone).length === 10,
      };
    })
    .sort((a, b) => b.totalSpending - a.totalSpending || b.outstandingBalance - a.outstandingBalance);
}

export function getPendingRecoveryCustomers(
  summaries: CustomerOfferSummary[],
): CustomerOfferSummary[] {
  return summaries
    .filter((c) => c.outstandingBalance > 0)
    .sort((a, b) => b.outstandingBalance - a.outstandingBalance || b.overdueDays - a.overdueDays);
}

export function getLoyalCustomers(
  summaries: CustomerOfferSummary[],
): CustomerOfferSummary[] {
  const withPurchases = summaries.filter((c) => c.purchaseCount > 0);
  if (withPurchases.length === 0) return [];
  const avgSpend =
    withPurchases.reduce((s, c) => s + c.totalSpending, 0) / withPurchases.length;
  return withPurchases
    .filter((c) => c.purchaseCount >= 2 || c.totalSpending >= avgSpend)
    .sort((a, b) => b.totalSpending - a.totalSpending || b.purchaseCount - a.purchaseCount);
}

export function getSlowMovingProducts(products: Product[], limit = 5): Product[] {
  return [...products]
    .filter((p) => p.stock > 0)
    .sort((a, b) => a.unitsSold30d - b.unitsSold30d)
    .slice(0, limit);
}

export function getFastSellingProducts(products: Product[], limit = 5): Product[] {
  return [...products]
    .filter((p) => p.stock > 0)
    .sort((a, b) => b.unitsSold30d - a.unitsSold30d)
    .slice(0, limit);
}
