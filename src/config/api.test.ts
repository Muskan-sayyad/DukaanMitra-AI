import { describe, expect, it } from 'vitest';
import { buildApiUrl, getApiBaseUrl } from './api';

describe('API URL helper', () => {
  it('uses relative /api paths when VITE_API_BASE_URL is blank (local Vite proxy)', () => {
    expect(getApiBaseUrl('')).toBe('');
    expect(getApiBaseUrl('   ')).toBe('');
    expect(buildApiUrl('/api/health', '')).toBe('/api/health');
    expect(buildApiUrl('/api/tts/telugu', '')).toBe('/api/tts/telugu');
  });

  it('prepends the configured Render backend URL and trims trailing slashes', () => {
    expect(getApiBaseUrl('https://dukaanmitra-ai.onrender.com/')).toBe(
      'https://dukaanmitra-ai.onrender.com',
    );
    expect(buildApiUrl('/api/health', 'https://dukaanmitra-ai.onrender.com/')).toBe(
      'https://dukaanmitra-ai.onrender.com/api/health',
    );
    expect(buildApiUrl('api/ai/ask', 'https://dukaanmitra-ai.onrender.com')).toBe(
      'https://dukaanmitra-ai.onrender.com/api/ai/ask',
    );
    expect(buildApiUrl('/api/tts/status', '  https://dukaanmitra-ai.onrender.com///  ')).toBe(
      'https://dukaanmitra-ai.onrender.com/api/tts/status',
    );
  });
});
