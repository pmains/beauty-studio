// First-party tracker. No third-party scripts, no fingerprinting.
// Sends events only with analytics consent; marketing identifiers only with marketing consent.

type Consent = { analytics: boolean; marketing: boolean; ts: string; version: string };
type CiEvent = { eventId: string; name: string; ts: string; page: string; props?: Record<string, string | number | boolean> };

const ENDPOINT = '/api/collect';
const CONSENT_KEY = 'ci_consent_v1';
const VID_KEY = 'ci_vid_v1';
const SID_KEY = 'ci_sid_v1';
const ATTR_KEY = 'ci_attr_v1';
const POLICY_VERSION = '2026-12-03';
const SESSION_IDLE_MS = 30 * 60 * 1000;
const MAX_QUEUE = 20;

const queue: CiEvent[] = [];
let flushTimer: number | null = null;
let initialized = false;

function uuid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function readConsent(): Consent | null {
  try {
    const raw = localStorage.getItem(CONSENT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Consent>;
    if (typeof parsed.analytics !== 'boolean' || typeof parsed.marketing !== 'boolean') return null;
    return { analytics: parsed.analytics, marketing: parsed.marketing, ts: parsed.ts ?? '', version: parsed.version ?? POLICY_VERSION };
  } catch {
    return null;
  }
}

function getVisitorId(): string {
  try {
    let id = localStorage.getItem(VID_KEY);
    if (!id) {
      id = uuid();
      localStorage.setItem(VID_KEY, id);
    }
    return id;
  } catch {
    // storage blocked: ephemeral id for this page load only
    const w = window as unknown as { __ciVid?: string };
    w.__ciVid ??= uuid();
    return w.__ciVid;
  }
}

function getSessionId(): string {
  const now = Date.now();
  try {
    const raw = sessionStorage.getItem(SID_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { id: string; ts: number };
      if (parsed.id && now - parsed.ts < SESSION_IDLE_MS) {
        sessionStorage.setItem(SID_KEY, JSON.stringify({ id: parsed.id, ts: now }));
        return parsed.id;
      }
    }
    const id = uuid();
    sessionStorage.setItem(SID_KEY, JSON.stringify({ id, ts: now }));
    captureAttribution();
    return id;
  } catch {
    const w = window as unknown as { __ciSid?: string };
    w.__ciSid ??= uuid();
    return w.__ciSid;
  }
}

type Attribution = {
  first: Record<string, string>;
  last: Record<string, string>;
};

function readCookie(name: string): string | null {
  const match = document.cookie.split('; ').find((c) => c.startsWith(name + '='));
  return match ? match.slice(name.length + 1) : null;
}

function captureAttribution(): void {
  if (!readConsent()?.marketing) return; // no ad identifiers without marketing consent
  const params = new URLSearchParams(window.location.search);
  const current: Record<string, string> = {};
  for (const key of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'fbclid', 'gclid', 'ttclid']) {
    const value = params.get(key);
    if (value) current[key] = value.slice(0, 300);
  }
  const fbp = readCookie('_fbp');
  if (fbp) current.fbp = fbp.slice(0, 300);
  let fbc = readCookie('_fbc');
  if (!fbc && current.fbclid) fbc = `fb.1.${Date.now()}.${current.fbclid}`;
  if (fbc) current.fbc = fbc.slice(0, 300);

  if (Object.keys(current).length === 0) return;
  let stored: Attribution = { first: {}, last: {} };
  try {
    const raw = localStorage.getItem(ATTR_KEY);
    if (raw) stored = JSON.parse(raw) as Attribution;
  } catch { /* ignore */ }
  if (!stored.first || Object.keys(stored.first).length === 0) stored.first = current;
  stored.last = current;
  try { localStorage.setItem(ATTR_KEY, JSON.stringify(stored)); } catch { /* ignore */ }
}

function currentSessionPayload() {
  const consent = readConsent();
  let attribution: Attribution | null = null;
  try {
    const raw = localStorage.getItem(ATTR_KEY);
    if (raw) attribution = JSON.parse(raw) as Attribution;
  } catch { /* ignore */ }
  const attr = attribution?.first ?? {};
  return {
    landingPath: location.pathname.slice(0, 512),
    referrer: (document.referrer || '').slice(0, 512),
    utmSource: attr.utm_source ?? null,
    utmMedium: attr.utm_medium ?? null,
    utmCampaign: attr.utm_campaign ?? null,
    utmContent: attr.utm_content ?? null,
    utmTerm: attr.utm_term ?? null,
    fbclid: consent?.marketing ? attr.fbclid ?? null : null,
    gclid: consent?.marketing ? attr.gclid ?? null : null,
    ttclid: consent?.marketing ? attr.ttclid ?? null : null,
    fbp: consent?.marketing ? attr.fbp ?? null : null,
    fbc: consent?.marketing ? attr.fbc ?? null : null,
    language: (navigator.language || '').slice(0, 20),
  };
}

function scheduleFlush(): void {
  if (flushTimer !== null) return;
  flushTimer = window.setTimeout(() => {
    flushTimer = null;
    flush();
  }, 1200);
}

function flush(): void {
  if (queue.length === 0) return;
  const consent = readConsent();
  if (!consent) return;
  const events = queue.splice(0, MAX_QUEUE);
  const payload = JSON.stringify({
    visitorId: getVisitorId(),
    sessionId: getSessionId(),
    consent: { analytics: consent.analytics, marketing: consent.marketing },
    session: currentSessionPayload(),
    events,
  });
  try {
    const blob = new Blob([payload], { type: 'text/plain;charset=UTF-8' });
    if (navigator.sendBeacon && navigator.sendBeacon(ENDPOINT, blob)) return;
  } catch { /* fall through */ }
  fetch(ENDPOINT, { method: 'POST', body: payload, headers: { 'content-type': 'text/plain' }, keepalive: true }).catch(() => {
    // Do not retry aggressively; events are best-effort.
  });
}

// A/B homepage assignment set by the edge middleware (cookie ab_home).
function abVariant(): string | null {
  const raw = readCookie('ab_home');
  return raw === 'control' || raw === 'a' || raw === 'b' ? raw : null;
}

function track(name: string, props?: Record<string, string | number | boolean>, opts?: { force?: boolean }): void {
  const consent = readConsent();
  const isConsentEvent = name === 'consent_updated';
  if (!consent && !opts?.force) return;
  if (!consent?.analytics && !isConsentEvent) return;
  if (queue.length >= MAX_QUEUE * 2) return;
  const eventId = uuid();
  const variant = abVariant();
  const finalProps = variant ? { ...(props ?? {}), ab_variant: variant } : props;
  const event = {
    eventId,
    name,
    ts: new Date().toISOString(),
    page: location.pathname.slice(0, 512),
    props: finalProps,
  };
  queue.push(event);
  try {
    document.dispatchEvent(new CustomEvent('ci:event', { detail: { name, props: finalProps, eventId } }));
  } catch { /* ignore */ }
  scheduleFlush();
}

function trackClick(event: MouseEvent): void {
  const target = event.target as Element | null;
  const anchor = target?.closest?.('a[href]') as HTMLAnchorElement | null;
  if (!anchor) return;
  const href = anchor.getAttribute('href') ?? '';
  // Any internal link to the booking page counts as a booking CTA click.
  if (href.startsWith('/reservar') || /^https?:\/\/[^/]+\/reservar/.test(href)) {
    let service = '';
    try { service = new URL(href, location.origin).searchParams.get('service') || ''; } catch { /* ignore */ }
    track('booking_cta_click', {
      surface: (anchor.getAttribute('data-ci') ?? anchor.className.slice(0, 40)) || 'link',
      ...(service ? { service } : {}),
    });
    return;
  }
  if (href.includes('wa.me') || href.includes('whatsapp.com')) {
    track('whatsapp_click', { surface: (anchor.getAttribute('data-ci') ?? anchor.className.slice(0, 40)) || 'link' });
  } else if (href.startsWith('tel:')) {
    track('phone_click', { surface: anchor.getAttribute('data-ci') ?? 'link' });
  } else if (href.includes('instagram.com')) {
    track('instagram_click', { surface: anchor.getAttribute('data-ci') ?? 'link' });
  }
}

function observeViews(): void {
  if (!('IntersectionObserver' in window)) return;
  const seen = new Set<string>();
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const el = entry.target as HTMLElement;
      if (el.id === 'precios' && !seen.has('pricing')) { seen.add('pricing'); track('pricing_view', { section: 'precios' }); }
      if (el.id === 'galeria' && !seen.has('gallery')) { seen.add('gallery'); track('gallery_view', { section: 'galeria' }); }
      const custom = el.getAttribute('data-ci-view');
      if (custom && !seen.has(custom)) { seen.add(custom); track(custom, { section: el.id || 'section' }); }
    }
  }, { threshold: 0.3 });
  document.querySelectorAll('#precios, #galeria, [data-ci-view]').forEach((el) => observer.observe(el));
}

function trackServiceView(): void {
  const slugs = ['manicura', 'pedicura', 'maquillaje', 'cejas', 'pestanas', 'unas-extension'];
  const first = location.pathname.split('/').filter(Boolean)[0] ?? '';
  if (slugs.includes(first)) track('service_view', { service: first });
  const servicePage = location.pathname.match(/^\/services\/([a-z0-9-]+)/);
  if (servicePage) track('service_view', { service: servicePage[1] });
}

// Dwell time + scroll depth, emitted once when the visitor leaves or backgrounds the page.
function initEngagement(): void {
  let visibleSince = document.visibilityState === 'visible' ? Date.now() : 0;
  let visibleMs = 0;
  let maxScroll = 0;
  let sent = false;

  const sampleScroll = () => {
    const doc = document.documentElement;
    const max = Math.max(1, doc.scrollHeight - window.innerHeight);
    maxScroll = Math.max(maxScroll, Math.min(100, Math.round((window.scrollY / max) * 100)));
  };
  window.addEventListener('scroll', sampleScroll, { passive: true });
  sampleScroll();

  const accumulate = () => {
    if (visibleSince) { visibleMs += Date.now() - visibleSince; visibleSince = 0; }
  };
  const emit = () => {
    accumulate();
    if (sent) return;
    sent = true;
    track('page_engagement', { seconds: Math.round(visibleMs / 1000), scroll_pct: maxScroll });
    flush();
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') emit();
    else if (!visibleSince) visibleSince = Date.now();
  });
  window.addEventListener('pagehide', emit);
}

function init(): void {
  if (initialized) return;
  initialized = true;

  window.addEventListener('click', trackClick, true);
  initEngagement();
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });

  window.addEventListener('ci:consent', () => {
    track('consent_updated', {
      analytics: readConsent()?.analytics ?? false,
      marketing: readConsent()?.marketing ?? false,
    }, { force: true });
    if (readConsent()?.analytics) setTimeout(() => track('page_view', { after_consent: true }), 0);
  });

  if (readConsent()?.analytics) {
    getSessionId();
    track('page_view', { path: location.pathname });
    trackServiceView();
    observeViews();
  } else {
    // Wait for a later consent grant; observers start then.
    window.addEventListener('ci:consent', () => {
      if (!readConsent()?.analytics) return;
      getSessionId();
      trackServiceView();
      observeViews();
    });
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}

// Public API for future booking flow instrumentation.
declare global {
  interface Window {
    CI?: { track: (name: string, props?: Record<string, string | number | boolean>) => void; getConsent: () => Consent | null };
  }
}

window.CI = { track: (name, props) => track(name, props), getConsent: readConsent };
