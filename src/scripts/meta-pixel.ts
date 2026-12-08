// Consent-gated Meta Pixel. Loads only after marketing consent; dedupes with server CAPI
// by passing our first-party eventId as Meta's eventID.

type Consent = { analytics: boolean; marketing: boolean };

const PIXEL_ID = '1205877019062095';
const CONSENT_KEY = 'ci_consent_v1';

const EVENT_MAP: Record<string, string> = {
  page_view: 'PageView',
  service_view: 'ViewContent',
  pricing_view: 'ViewContent',
  whatsapp_click: 'Contact',
  phone_click: 'Contact',
  booking_start: 'InitiateCheckout',
};

function readConsent(): Consent | null {
  try {
    const raw = localStorage.getItem(CONSENT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Consent>;
    if (typeof parsed.analytics !== 'boolean' || typeof parsed.marketing !== 'boolean') return null;
    return { analytics: parsed.analytics, marketing: parsed.marketing };
  } catch {
    return null;
  }
}

type Fbq = {
  (...args: unknown[]): void;
  queue?: unknown[];
  loaded?: boolean;
  version?: string;
  callMethod?: (...args: unknown[]) => void;
};
declare global {
  interface Window {
    fbq?: Fbq;
    _fbq?: Fbq;
  }
}

let initialized = false;

function ensureFbq(): Fbq {
  if (window.fbq) return window.fbq;
  const fbq = function (...args: unknown[]) {
    const q = window.fbq as Fbq;
    if (q.callMethod) q.callMethod(...args); else q.queue!.push(args);
  } as Fbq;
  fbq.push = fbq;
  fbq.loaded = true;
  fbq.version = '2.0';
  fbq.queue = [];
  window.fbq = fbq;
  window._fbq = fbq;
  const script = document.createElement('script');
  script.async = true;
  script.src = 'https://connect.facebook.net/en_US/fbevents.js';
  document.head.appendChild(script);
  return fbq;
}

function initPixel() {
  if (initialized) return;
  const fbq = ensureFbq();
  fbq('init', PIXEL_ID);
  fbq('consent', 'grant');
  initialized = true;
}

document.addEventListener('ci:event', (e) => {
  const detail = (e as CustomEvent<{ name: string; props?: Record<string, unknown>; eventId: string }>).detail;
  if (!detail) return;
  const consent = readConsent();
  if (!consent?.marketing) return;
  const metaName = EVENT_MAP[detail.name];
  if (!metaName) return;
  initPixel();
  (window.fbq as Fbq)('track', metaName, detail.props ?? {}, { eventID: detail.eventId });
});

window.addEventListener('ci:consent', () => {
  const consent = readConsent();
  if (consent?.marketing) {
    initPixel();
  } else if (initialized && window.fbq) {
    window.fbq('consent', 'revoke');
  }
});

// If consent was granted on a previous visit, initialize and send PageView.
if (readConsent()?.marketing) {
  initPixel();
  (window.fbq as Fbq)('track', 'PageView');
}
