import type { Customer } from '../types/domain';

const HONORIFICS = new Set([
  'mr',
  'mrs',
  'ms',
  'miss',
  'dr',
  'shri',
  'sri',
  'smt',
  'ji',
  'garu',
  'andi',
  'bhai',
  'bhaiya',
  'anna',
  'akka',
  'sir',
  'madam',
  'जी',
  'श्री',
  'श्रीमती',
  'గారు',
  'అండి',
  'శ్రీ',
  'శ్రీమతి',
]);

const WALK_IN_NAMES = new Set([
  '',
  'walk in',
  'walk in customer',
  'walkin',
  'walkin customer',
  'customer',
  'cash customer',
  'unknown',
  'unknown customer',
  'na',
  'n a',
  'none',
]);

// Keeps ASCII alphanumeric, Telugu (\u0C00-\u0C7F), and Devanagari (\u0900-\u097F) characters.
const PUNCTUATION_RE = /[^\p{L}\p{N}\p{M}\s]/gu;

/**
 * Extracts a canonical 10-digit Indian phone number if at least 10 digits exist.
 * Returns an empty string for blank or partial numbers so they never false-match.
 */
export function normalizePhone(phone?: string | null): string {
  if (!phone) return '';
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 10) return digits;
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length > 10) return digits.slice(-10);
  return '';
}

/**
 * Normalizes a customer name for exact duplicate/match comparison:
 * - Lowercases, strips punctuation, collapses whitespace
 * - Strips leading/trailing common Indian honorifics (e.g. Sri, Mr, Ji, Garu, గారు, जी)
 *   while never stripping the final remaining name token.
 */
export function normalizeCustomerName(name: string): string {
  const cleaned = name
    .trim()
    .toLowerCase()
    .replace(PUNCTUATION_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return '';

  const tokens = cleaned.split(' ').filter(Boolean);
  while (tokens.length > 1 && HONORIFICS.has(tokens[0])) {
    tokens.shift();
  }
  while (tokens.length > 1 && HONORIFICS.has(tokens[tokens.length - 1])) {
    tokens.pop();
  }
  return tokens.join(' ');
}

export function isWalkInName(name?: string | null): boolean {
  if (!name) return true;
  const normalized = normalizeCustomerName(name);
  return WALK_IN_NAMES.has(normalized);
}

export interface CustomerMatchResult {
  customer: Customer;
  matchedBy: 'id' | 'phone' | 'name';
}

/**
 * Returns all customers with an exact normalized full-name match (never partial/fuzzy).
 */
export function findExactNameMatches(
  customers: Customer[],
  name?: string | null,
  options?: { excludeId?: string },
): Customer[] {
  if (!name || isWalkInName(name)) return [];
  const normalizedName = normalizeCustomerName(name);
  if (!normalizedName) return [];
  const pool = options?.excludeId
    ? customers.filter((c) => c.id !== options.excludeId)
    : customers;
  return pool.filter((c) => normalizeCustomerName(c.name) === normalizedName);
}

/**
 * Deterministically matches an existing customer WITHOUT partial/fuzzy auto-merging:
 * 1. Exact ID match (explicitly selected by the shopkeeper)
 * 2. If a valid 10-digit phone number is provided: match ONLY by exact normalized phone.
 *    If no customer has that exact phone, return null (NEVER fall through to name matching —
 *    same name + different phone must remain separate customers).
 * 3. If NO phone number is provided: match ONLY by exact normalized full name (honorifics ignored),
 *    and ONLY when exactly one customer matches (ambiguous matches return null so UI asks the user).
 */
export function findMatchingCustomer(
  customers: Customer[],
  query: { customerId?: string | null; name?: string | null; phone?: string | null },
  options?: { excludeId?: string },
): CustomerMatchResult | null {
  const pool = options?.excludeId
    ? customers.filter((c) => c.id !== options.excludeId)
    : customers;

  if (query.customerId) {
    const byId = pool.find((c) => c.id === query.customerId);
    if (byId) {
      return { customer: byId, matchedBy: 'id' };
    }
  }

  const normalizedPhone = normalizePhone(query.phone);
  if (normalizedPhone) {
    const byPhone = pool.find((c) => {
      const existingPhone = normalizePhone(c.phone);
      return existingPhone.length === 10 && existingPhone === normalizedPhone;
    });
    return byPhone ? { customer: byPhone, matchedBy: 'phone' } : null;
  }

  const exactNameMatches = findExactNameMatches(pool, query.name);
  if (exactNameMatches.length === 1) {
    return { customer: exactNameMatches[0], matchedBy: 'name' };
  }

  return null;
}

/**
 * Finds partial/similar existing customers strictly for UI warnings — NEVER for auto-merging.
 */
export function findSimilarCustomerCandidates(
  customers: Customer[],
  name?: string | null,
): Customer[] {
  if (!name || isWalkInName(name)) return [];
  const target = normalizeCustomerName(name);
  if (!target || target.length < 3) return [];

  const targetTokens = new Set(target.split(' ').filter((t) => t.length >= 3));
  return customers.filter((c) => {
    const candidate = normalizeCustomerName(c.name);
    if (!candidate || candidate === target) return false;
    if (candidate.includes(target) || target.includes(candidate)) return true;
    const candidateTokens = candidate.split(' ').filter((t) => t.length >= 3);
    return candidateTokens.some((t) => targetTokens.has(t));
  });
}
