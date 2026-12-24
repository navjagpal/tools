export const ALL_HTTP_ORIGINS = ['https://*/*', 'http://*/*'] as const;

/**
 * Converts a media URL into a Chrome host-permission origin pattern (e.g. `https://cdn.example.com/*`).
 * Returns `null` for non-HTTP(S) URLs.
 */
export function originPatternFromUrl(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    // Chrome match patterns ignore explicit port numbers in the origin pattern
    return `${u.protocol}//${u.hostname}/*`;
  } catch {
    return null;
  }
}

export function extractHostname(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname;
  } catch {
    return rawUrl;
  }
}

export async function hasOriginPermission(rawUrl: string): Promise<boolean> {
  if (typeof chrome === 'undefined' || !chrome.permissions?.contains) return true;
  const pattern = originPatternFromUrl(rawUrl);
  if (!pattern) return true;
  try {
    return await chrome.permissions.contains({ origins: [pattern] });
  } catch {
    return false;
  }
}

export async function hasAllHostsPermission(): Promise<boolean> {
  if (typeof chrome === 'undefined' || !chrome.permissions?.contains) return true;
  try {
    return await chrome.permissions.contains({ origins: [...ALL_HTTP_ORIGINS] });
  } catch {
    return false;
  }
}

export async function requestOriginPermission(rawUrl: string): Promise<boolean> {
  if (typeof chrome === 'undefined' || !chrome.permissions?.request) return true;
  const pattern = originPatternFromUrl(rawUrl);
  if (!pattern) return true;
  return chrome.permissions.request({ origins: [pattern] });
}

export async function requestAllHostsPermission(): Promise<boolean> {
  if (typeof chrome === 'undefined' || !chrome.permissions?.request) return true;
  return chrome.permissions.request({ origins: [...ALL_HTTP_ORIGINS] });
}

export async function revokeAllHostsPermission(): Promise<boolean> {
  if (typeof chrome === 'undefined' || !chrome.permissions?.remove) return true;
  try {
    return await chrome.permissions.remove({ origins: [...ALL_HTTP_ORIGINS] });
  } catch {
    return false;
  }
}
