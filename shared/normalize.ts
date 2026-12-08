// Shared normalization + hashing helpers (Workers, browser and Node compatible).

export function normalizeEmail(value: string): string | null {
  const email = value.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 254) return null;
  return email;
}

/**
 * Normalize a phone number to E.164. Defaults to Peru (+51) for 9-digit local numbers.
 * Returns null when the value cannot be interpreted.
 */
export function normalizePhoneE164(value: string, defaultCountryCode = '51'): string | null {
  let digits = value.replace(/[^\d+]/g, '');
  if (!digits) return null;
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('+')) {
    digits = digits.slice(1);
  } else if (digits.length === 9 && defaultCountryCode) {
    digits = defaultCountryCode + digits;
  } else if (digits.length === 10 && digits.startsWith('0')) {
    digits = (defaultCountryCode || '') + digits.slice(1);
  }
  if (!/^\d{8,15}$/.test(digits)) return null;
  return '+' + digits;
}

export async function sha256Hex(value: string): Promise<string> {
  const data = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function coarseDeviceCategory(ua: string): 'mobile' | 'tablet' | 'desktop' {
  if (/iPad|Tablet|Android(?!.*Mobile)/i.test(ua)) return 'tablet';
  if (/Mobi|Android|iPhone/i.test(ua)) return 'mobile';
  return 'desktop';
}

export function coarseBrowserFamily(ua: string): string {
  if (/Edg\//.test(ua)) return 'edge';
  if (/OPR\//.test(ua)) return 'opera';
  if (/SamsungBrowser/.test(ua)) return 'samsung';
  if (/Firefox\//.test(ua)) return 'firefox';
  if (/Chrome\//.test(ua)) return 'chrome';
  if (/Safari\//.test(ua)) return 'safari';
  return 'other';
}

/** Constant-time-ish string comparison for bearer tokens. */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
