import { describe, expect, it } from 'vitest';
import type { Customer } from '../types/domain';
import {
  findExactNameMatches,
  findMatchingCustomer,
  findSimilarCustomerCandidates,
  isWalkInName,
  normalizeCustomerName,
  normalizePhone,
} from './customerMatcher';

const SAMPLE_CUSTOMERS: Customer[] = [
  {
    id: 'c1',
    name: 'Raju Yadav',
    phone: '9848012345',
    preferredLanguage: 'te',
    creditLimit: 4000,
    createdAt: '2026-12-01T10:00:00Z',
  },
  {
    id: 'c2',
    name: 'Suresh Kumar',
    phone: '9876543210',
    preferredLanguage: 'hi',
    creditLimit: 3000,
    createdAt: '2026-12-02T10:00:00Z',
  },
  {
    id: 'c3',
    name: 'Suresh Reddy',
    phone: '9123456789',
    preferredLanguage: 'te',
    creditLimit: 3000,
    createdAt: '2026-12-03T10:00:00Z',
  },
];

describe('customerMatcher', () => {
  it('normalizes names and strips common Indian honorifics', () => {
    expect(normalizeCustomerName('  Sri Raju Yadav Garu! ')).toBe('raju yadav');
    expect(normalizeCustomerName('Mr. Suresh Kumar Ji')).toBe('suresh kumar');
    expect(normalizeCustomerName('రాజు గారు')).toBe('రాజు');
    expect(normalizeCustomerName('रमेश जी')).toBe('रमेश');
    // Never strips the only token in a name
    expect(normalizeCustomerName('Garu')).toBe('garu');
  });

  it('normalizes exact 10-digit Indian phone numbers and rejects partial numbers', () => {
    expect(normalizePhone('+91 98480-12345')).toBe('9848012345');
    expect(normalizePhone('09848012345')).toBe('9848012345');
    expect(normalizePhone('9848012345')).toBe('9848012345');
    expect(normalizePhone('98480')).toBe('');
    expect(normalizePhone('')).toBe('');
  });

  it('detects walk-in placeholders accurately', () => {
    expect(isWalkInName('')).toBe(true);
    expect(isWalkInName('Walk-in Customer')).toBe(true);
    expect(isWalkInName('Cash Customer')).toBe(true);
    expect(isWalkInName('Raju Yadav')).toBe(false);
  });

  it('matches existing customers by exact ID, exact 10-digit phone, or exact normalized name', () => {
    expect(
      findMatchingCustomer(SAMPLE_CUSTOMERS, { customerId: 'c1', name: 'Other Name' }),
    ).toMatchObject({ customer: { id: 'c1' }, matchedBy: 'id' });

    expect(
      findMatchingCustomer(SAMPLE_CUSTOMERS, { name: 'Different Spelling', phone: '+91 98480 12345' }),
    ).toMatchObject({ customer: { id: 'c1' }, matchedBy: 'phone' });

    expect(
      findMatchingCustomer(SAMPLE_CUSTOMERS, { name: 'Raju Yadav Garu' }),
    ).toMatchObject({ customer: { id: 'c1' }, matchedBy: 'name' });
  });

  it('never auto-merges customers based on partial or fuzzy names', () => {
    expect(findMatchingCustomer(SAMPLE_CUSTOMERS, { name: 'Raju' })).toBeNull();
    expect(findMatchingCustomer(SAMPLE_CUSTOMERS, { name: 'Suresh' })).toBeNull();
    expect(findMatchingCustomer(SAMPLE_CUSTOMERS, { name: 'Suresh Patel' })).toBeNull();

    // Similar candidates are available strictly for UI warnings, never auto-merge
    const similar = findSimilarCustomerCandidates(SAMPLE_CUSTOMERS, 'Suresh');
    expect(similar.map((c) => c.id)).toEqual(['c2', 'c3']);
  });

  it('keeps Hari vs Harish and Ravi vs Ravinder as completely different customers', () => {
    const customers: Customer[] = [
      {
        id: 'c-hari',
        name: 'Hari',
        phone: '9848011111',
        preferredLanguage: 'te',
        creditLimit: 3000,
        createdAt: '2026-12-01T10:00:00Z',
      },
      {
        id: 'c-ravi',
        name: 'Ravi',
        phone: '9848022222',
        preferredLanguage: 'en',
        creditLimit: 3000,
        createdAt: '2026-12-01T10:00:00Z',
      },
    ];

    expect(findMatchingCustomer(customers, { name: 'Harish' })).toBeNull();
    expect(findMatchingCustomer(customers, { name: 'Harish', phone: '9848099999' })).toBeNull();
    expect(findMatchingCustomer(customers, { name: 'Ravinder' })).toBeNull();
    expect(findMatchingCustomer(customers, { name: 'Ravinder', phone: '9848088888' })).toBeNull();
  });

  it('handles same name + same/different phone and formatting rules strictly', () => {
    const customers: Customer[] = [
      {
        id: 'c-hari-1',
        name: 'Hari',
        phone: '9848011111',
        preferredLanguage: 'te',
        creditLimit: 3000,
        createdAt: '2026-12-01T10:00:00Z',
      },
    ];

    // Same name + same normalized phone -> same customer
    expect(
      findMatchingCustomer(customers, { name: 'Hari', phone: '9848011111' }),
    ).toMatchObject({ customer: { id: 'c-hari-1' }, matchedBy: 'phone' });

    // Same phone with different formatting -> same customer
    expect(
      findMatchingCustomer(customers, { name: 'Hari', phone: '+91 98480-11111' }),
    ).toMatchObject({ customer: { id: 'c-hari-1' }, matchedBy: 'phone' });
    expect(
      findMatchingCustomer(customers, { name: 'Hari', phone: '09848011111' }),
    ).toMatchObject({ customer: { id: 'c-hari-1' }, matchedBy: 'phone' });

    // Same name + DIFFERENT phone -> DIFFERENT customer (must NOT merge!)
    expect(
      findMatchingCustomer(customers, { name: 'Hari', phone: '9848022222' }),
    ).toBeNull();

    // Ambiguous exact name matches without phone -> return null so UI asks shopkeeper
    const ambiguous = [
      ...customers,
      {
        id: 'c-hari-2',
        name: 'Hari',
        phone: '9848022222',
        preferredLanguage: 'te' as const,
        creditLimit: 3000,
        createdAt: '2026-12-02T10:00:00Z',
      },
    ];
    expect(findMatchingCustomer(ambiguous, { name: 'Hari' })).toBeNull();
    expect(findExactNameMatches(ambiguous, 'Hari').map((c) => c.id)).toEqual([
      'c-hari-1',
      'c-hari-2',
    ]);
  });
});
