const SAFE_RELATIVE_MODULE_PATH = /^\/modules\/[a-zA-Z0-9._/-]+$/;

/**
 * Validate a module entry URL before mounting it in iframe, script, or dynamic import.
 */
export function isSafeModuleUrl(rawUrl, currentOrigin, allowedExternalOrigins = []) {
  if (typeof rawUrl !== 'string') return false;
  const url = rawUrl.trim();
  if (!url || /[\x00-\x1F\x7F]/.test(url) || url.includes('..') || url.startsWith('//')) {
    return false;
  }

  if (url.startsWith('/')) {
    return SAFE_RELATIVE_MODULE_PATH.test(url);
  }

  try {
    const parsed = new URL(url, currentOrigin);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    return parsed.origin === currentOrigin || allowedExternalOrigins.includes(parsed.origin);
  } catch {
    return false;
  }
}
