import { describe, expect, it } from 'vitest';
import { createSeedState } from '../data/seedData';
import { buildBillItems, getCustomerBalance } from './calculations';
import { shopReducer } from './ShopContext';

describe('shopReducer customer registration & billing consistency', () => {
  it('auto-registers a new customer on first credit bill, links ID, adds credit ledger, and deducts stock', () => {
    const initial = createSeedState();
    const rice = initial.products.find((p) => p.id === 'prod-rice')!;
    const items = buildBillItems([{ product: rice, quantity: 2 }]);
    const total = items[0].lineTotal;

    const next = shopReducer(initial, {
      type: 'CREATE_BILL',
      payload: {
        customerId: null,
        customerName: 'Anil Reddy',
        customerPhone: '+91 90001 22334',
        items,
        discount: 0,
        amountPaid: 0,
        paymentMode: 'credit',
        source: 'voice',
        language: 'te',
      },
    });

    expect(next.customers.length).toBe(initial.customers.length + 1);
    const createdCustomer = next.customers[0];
    expect(createdCustomer.name).toBe('Anil Reddy');
    expect(createdCustomer.phone).toBe('9000122334');
    expect(createdCustomer.preferredLanguage).toBe('te');

    const bill = next.bills[0];
    expect(bill.customerId).toBe(createdCustomer.id);
    expect(bill.customerName).toBe('Anil Reddy');
    expect(bill.creditAmount).toBe(total);

    // Credit ledger entry created and derived balance matches bill credit
    expect(next.ledger.length).toBe(initial.ledger.length + 1);
    expect(getCustomerBalance(createdCustomer.id, next.ledger)).toBe(total);

    // Inventory stock deducted accurately
    const updatedRice = next.products.find((p) => p.id === 'prod-rice')!;
    expect(updatedRice.stock).toBe(rice.stock - 2);
    expect(updatedRice.unitsSold30d).toBe(rice.unitsSold30d + 2);
  });

  it('auto-registers a new customer on cash/UPI bill without creating any unintended credit balance', () => {
    const initial = createSeedState();
    const sugar = initial.products.find((p) => p.id === 'prod-sugar')!;
    const items = buildBillItems([{ product: sugar, quantity: 3 }]);
    const total = items[0].lineTotal;

    const next = shopReducer(initial, {
      type: 'CREATE_BILL',
      payload: {
        customerId: null,
        customerName: 'Kavitha Rao',
        items,
        discount: 0,
        amountPaid: total,
        paymentMode: 'upi',
        source: 'ai_text',
        language: 'en',
      },
    });

    expect(next.customers.length).toBe(initial.customers.length + 1);
    const created = next.customers[0];
    expect(created.name).toBe('Kavitha Rao');
    expect(next.ledger.length).toBe(initial.ledger.length);
    expect(getCustomerBalance(created.id, next.ledger)).toBe(0);
    expect(next.bills[0].customerId).toBe(created.id);
    expect(next.bills[0].creditAmount).toBe(0);
  });

  it('matches existing customer by normalized name or phone without creating duplicates', () => {
    const initial = createSeedState();
    const raju = initial.customers.find((c) => c.id === 'cust-raju')!;
    const prevRajuBalance = getCustomerBalance(raju.id, initial.ledger);
    const rice = initial.products.find((p) => p.id === 'prod-rice')!;
    const items = buildBillItems([{ product: rice, quantity: 1 }]);
    const total = items[0].lineTotal;

    // Match by honorific-wrapped normalized name
    const nextByName = shopReducer(initial, {
      type: 'CREATE_BILL',
      payload: {
        customerId: null,
        customerName: 'Sri Raju Yadav Garu',
        items,
        discount: 0,
        amountPaid: 0,
        paymentMode: 'credit',
        source: 'voice',
        language: 'te',
      },
    });

    expect(nextByName.customers.length).toBe(initial.customers.length);
    expect(nextByName.bills[0].customerId).toBe(raju.id);
    expect(getCustomerBalance(raju.id, nextByName.ledger)).toBe(prevRajuBalance + total);

    // Match by exact 10-digit phone even with a different spelling
    const nextByPhone = shopReducer(initial, {
      type: 'CREATE_BILL',
      payload: {
        customerId: null,
        customerName: 'R. Y.',
        customerPhone: `+91 ${raju.phone}`,
        items,
        discount: 0,
        amountPaid: total,
        paymentMode: 'cash',
        source: 'manual',
        language: 'en',
      },
    });

    expect(nextByPhone.customers.length).toBe(initial.customers.length);
    expect(nextByPhone.bills[0].customerId).toBe(raju.id);
  });

  it('prevents duplicates by phone or exact name without phone, while allowing same name with different phone', () => {
    const initial = createSeedState();
    const existing = initial.customers[0];

    const dupByPhone = shopReducer(initial, {
      type: 'ADD_CUSTOMER',
      payload: {
        id: 'cust-dup-1',
        name: 'Completely Different Name',
        phone: existing.phone,
        preferredLanguage: 'en',
        creditLimit: 2000,
        createdAt: new Date().toISOString(),
      },
    });
    expect(dupByPhone.customers.length).toBe(initial.customers.length);

    // Same name + NO phone -> matched by exact normalized full name, not duplicated
    const dupByNameNoPhone = shopReducer(initial, {
      type: 'ADD_CUSTOMER',
      payload: {
        id: 'cust-dup-2',
        name: `${existing.name} Ji`,
        phone: '',
        preferredLanguage: 'hi',
        creditLimit: 2000,
        createdAt: new Date().toISOString(),
      },
    });
    expect(dupByNameNoPhone.customers.length).toBe(initial.customers.length);

    // Same name + DIFFERENT phone -> DIFFERENT person, must NOT merge!
    const sameNameDifferentPhone = shopReducer(initial, {
      type: 'ADD_CUSTOMER',
      payload: {
        id: 'cust-diff-phone',
        name: existing.name,
        phone: '9090909090',
        preferredLanguage: 'hi',
        creditLimit: 2000,
        createdAt: new Date().toISOString(),
      },
    });
    expect(sameNameDifferentPhone.customers.length).toBe(initial.customers.length + 1);
  });

  it('does not auto-register walk-in customers', () => {
    const initial = createSeedState();
    const rice = initial.products.find((p) => p.id === 'prod-rice')!;
    const items = buildBillItems([{ product: rice, quantity: 1 }]);

    const next = shopReducer(initial, {
      type: 'CREATE_BILL',
      payload: {
        customerId: null,
        customerName: 'Walk-in Customer',
        items,
        discount: 0,
        amountPaid: items[0].lineTotal,
        paymentMode: 'cash',
        source: 'manual',
        language: 'en',
      },
    });

    expect(next.customers.length).toBe(initial.customers.length);
    expect(next.bills[0].customerId).toBeNull();
    expect(next.bills[0].customerName).toBe('Walk-in Customer');
    expect(next.ledger.length).toBe(initial.ledger.length);
  });
});
