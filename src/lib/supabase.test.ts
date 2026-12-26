import { afterEach, describe, expect, it } from 'vitest';
import { buildAuthHeaders, setAuthTokenProvider } from './supabase';

describe('supabase auth header helper', () => {
  afterEach(() => {
    setAuthTokenProvider(null);
  });

  it('attaches Bearer token when signed in', async () => {
    setAuthTokenProvider(() => 'mock-jwt-access-token');
    const headers = await buildAuthHeaders();
    expect(headers['Content-Type']).toBe('application/json');
    expect(headers.Authorization).toBe('Bearer mock-jwt-access-token');
  });

  it('omits Authorization header when signed out', async () => {
    setAuthTokenProvider(() => null);
    const headers = await buildAuthHeaders({ 'X-Test': '1' });
    expect(headers['Content-Type']).toBe('application/json');
    expect(headers['X-Test']).toBe('1');
    expect(headers.Authorization).toBeUndefined();
  });
});
