import { CoreAuth } from '@modular-os/bridge';

/**
 * apiClient: Centralized HTTP client using HttpOnly cookie auth and deduplicated token refresh.
 */
const BASE_URL = import.meta.env.VITE_API_URL || '/api/core';
const AUTH_EXEMPT_RE = /\/extensions\/cams\/(?:login|refresh|logout)$/;

class ApiClient {
  constructor(baseUrl = BASE_URL) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
  }

  async request(endpoint, options = {}) {
    const url = endpoint.startsWith('http')
      ? endpoint
      : `${this.baseUrl}${endpoint.startsWith('/') ? '' : '/'}${endpoint}`;

    const headers = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
      ...(options.headers || {}),
    };

    const config = {
      ...options,
      credentials: 'include',
      headers,
    };

    try {
      const response = await fetch(url, config);
      const data = await response.json().catch(() => null);

      if (response.status === 401 && !options._retried && !AUTH_EXEMPT_RE.test(endpoint)) {
        const refreshed = await CoreAuth.refreshSession(this.baseUrl);
        if (refreshed) {
          return this.request(endpoint, { ...options, _retried: true });
        }
        CoreAuth.clearSession();
        CoreAuth.requireLogin();
      }

      if (!response.ok) {
        const error = new Error(data?.message || `HTTP ${response.status}: Yêu cầu thất bại.`);
        error.status = response.status;
        error.data = data;
        throw error;
      }

      return data;
    } catch (err) {
      console.error(`[API Error] ${options.method || 'GET'} ${url}:`, err.message);
      throw err;
    }
  }

  get(endpoint, headers = {}) {
    return this.request(endpoint, { method: 'GET', headers });
  }

  post(endpoint, body = {}, headers = {}) {
    return this.request(endpoint, { method: 'POST', body: JSON.stringify(body), headers });
  }

  put(endpoint, body = {}, headers = {}) {
    return this.request(endpoint, { method: 'PUT', body: JSON.stringify(body), headers });
  }

  delete(endpoint, headers = {}) {
    return this.request(endpoint, { method: 'DELETE', headers });
  }
}

export const api = new ApiClient();
export default api;
