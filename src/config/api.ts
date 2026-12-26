/**
 * Shared API URL builder for DukaanMitra AI.
 *
 * - Local dev / when VITE_API_BASE_URL is blank: returns relative '/api/...'
 *   so Vite's dev proxy forwards requests to http://127.0.0.1:8000.
 * - Production (Vercel): set VITE_API_BASE_URL=https://dukaanmitra-ai.onrender.com
 *   so requests go directly to the deployed FastAPI backend on Render.
 */
export function getApiBaseUrl(overrideBase?: string): string {
  const raw =
    overrideBase !== undefined
      ? overrideBase
      : typeof import.meta !== 'undefined' && import.meta.env
        ? String(import.meta.env.VITE_API_BASE_URL ?? '')
        : '';
  return raw.trim().replace(/\/+$/, '');
}

export function buildApiUrl(path: string, overrideBase?: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const baseUrl = getApiBaseUrl(overrideBase);
  return baseUrl ? `${baseUrl}${normalizedPath}` : normalizedPath;
}
