// A/B test assignment for the homepage.
//
// The current homepage at "/" stays the control. Alternate layouts live at
// /alternates/a/ and /alternates/b/ and are ONLY served at "/" to a share of
// traffic when the AB_HOME env var is configured, e.g.:
//   AB_HOME="a=25,b=25"   -> 25% variant A, 25% variant B, 50% control
// Unset / empty AB_HOME means the test is off: every visitor gets the control.
//
// Assignment is sticky via the `ab_home` cookie (30 days). The cookie is
// readable by JS so the first-party tracker can attach `ab_variant` to events.
// Direct visits to a variant (e.g. ads linking to /alternates/a/) also set the
// assignment cookie, so events and bookings from that traffic are attributed.
// Internal previews: /?ab=a | /?ab=b | /?ab=control | /?ab=off
// Bot/crawler user agents always receive the control page (no assignment).

interface Env {
  ASSETS: Fetcher;
  AB_HOME?: string;
  DB?: D1Database;
}

type Variant = 'control' | 'a' | 'b';

const COOKIE = 'ab_home';
const COOKIE_SECONDS = 30 * 24 * 60 * 60;
const VALID = new Set<string>(['control', 'a', 'b']);
const BOT_RE =
  /(bot|crawl|spider|slurp|bingpreview|facebookexternalhit|embedd|preview|monitor|uptime|curl|wget|python-requests|conduit|validator|headless)/i;

function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get('Cookie');
  if (!header) return null;
  const match = header
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(name + '='));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : null;
}

function cookieHeader(value: string, maxAge: number, secure: boolean): string {
  return `${COOKIE}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAge}; SameSite=Lax${secure ? '; Secure' : ''}`;
}

function weightsFromEnv(env: Env): Array<[Exclude<Variant, 'control'>, number]> {
  const spec = (env.AB_HOME ?? '').trim();
  if (!spec) return [];
  const out: Array<[Exclude<Variant, 'control'>, number]> = [];
  for (const part of spec.split(',')) {
    const [rawName, rawWeight] = part.split('=').map((s) => s.trim());
    const weight = Number(rawWeight);
    if ((rawName === 'a' || rawName === 'b') && Number.isFinite(weight) && weight > 0) {
      out.push([rawName, weight]);
    }
  }
  return out;
}

function pickWeighted(weights: Array<[Exclude<Variant, 'control'>, number]>): Variant {
  const bytes = new Uint32Array(1);
  crypto.getRandomValues(bytes);
  const roll = (bytes[0] / 0x100000000) * 100; // 0..100
  let acc = 0;
  for (const [name, weight] of weights) {
    acc += weight;
    if (roll < acc) return name;
  }
  return 'control'; // remainder of the 100% share
}

// Anonymous landing counter: one increment per successful page load, no cookies,
// no IP, no identifiers. Aggregate rows only (day + variant).
function recordHit(
  env: Env,
  waitUntil: ((p: Promise<unknown>) => void) | undefined,
  landing: Variant,
): void {
  if (!env.DB) return;
  const day = new Date().toISOString().slice(0, 10);
  const write = env.DB.prepare(
    `INSERT INTO page_hits (day, landing, hits) VALUES (?1, ?2, 1)
     ON CONFLICT(day, landing) DO UPDATE SET hits = hits + 1`,
  )
    .bind(day, landing)
    .run()
    .catch(() => {});
  if (waitUntil) waitUntil(write);
}

export const onRequest = async (context: {
  request: Request;
  env: Env;
  next: () => Promise<Response>;
  waitUntil?: (p: Promise<unknown>) => void;
}): Promise<Response> => {
  const { request, env, next, waitUntil } = context;
  const url = new URL(request.url);
  // Direct visits to a variant (e.g. ad traffic to /alternates/a/) must also carry
  // the assignment cookie, so the tracker and booking attribution see it.
  const altMatch = /^\/alternates\/(a|b)\/?$/.exec(url.pathname);
  if (altMatch && (request.method === 'GET' || request.method === 'HEAD')) {
    const variant = altMatch[1] as Variant;
    const secure = url.protocol === 'https:';
    const res = await next();
    const altUa = request.headers.get('User-Agent') ?? '';
    if (request.method === 'GET' && res.status === 200 && !BOT_RE.test(altUa)) {
      recordHit(env, waitUntil, variant);
    }
    if (readCookie(request, COOKIE) === variant) return res;
    const wrapped = new Response(res.body, res);
    wrapped.headers.append('set-cookie', cookieHeader(variant, COOKIE_SECONDS, secure));
    wrapped.headers.set('vary', 'Cookie');
    wrapped.headers.set('x-ab-variant', variant);
    return wrapped;
  }

  const isHome = url.pathname === '/' || url.pathname === '/index.html';
  if (!isHome || (request.method !== 'GET' && request.method !== 'HEAD')) return next();

  const ua = request.headers.get('User-Agent') ?? '';
  if (BOT_RE.test(ua)) return next();

  const secure = url.protocol === 'https:';
  const weights = weightsFromEnv(env);
  const storedRaw = readCookie(request, COOKIE);
  const stored = storedRaw && VALID.has(storedRaw) ? (storedRaw as Variant) : null;
  const override = url.searchParams.get('ab');

  let variant: Variant = 'control';
  let setCookie: string | null = null;

  if (override !== null) {
    if (override === 'off') {
      variant = 'control';
      setCookie = cookieHeader('control', 0, secure);
    } else if (VALID.has(override)) {
      variant = override as Variant;
      setCookie = cookieHeader(variant, COOKIE_SECONDS, secure);
    } else if (stored) {
      variant = stored;
    } else if (weights.length > 0) {
      variant = pickWeighted(weights);
      setCookie = cookieHeader(variant, COOKIE_SECONDS, secure);
    }
  } else if (stored) {
    variant = stored;
  } else if (weights.length > 0) {
    variant = pickWeighted(weights);
    setCookie = cookieHeader(variant, COOKIE_SECONDS, secure);
  }

  // Test is "active" for this response when we are assigning, overriding,
  // or respecting an existing assignment cookie.
  const active = setCookie !== null || stored !== null || weights.length > 0 || override !== null;

  let response: Response;
  if (variant === 'a' || variant === 'b') {
    const assetUrl = new URL(`/alternates/${variant}/`, url.origin);
    const asset = await env.ASSETS.fetch(new Request(assetUrl.toString(), request));
    response = new Response(asset.body, asset);
    response.headers.set('cache-control', 'private, no-store');
    response.headers.set('vary', 'Cookie');
  } else {
    response = await next();
    if (active) {
      response = new Response(response.body, response);
      response.headers.set('cache-control', 'private, no-store');
      response.headers.set('vary', 'Cookie');
    }
  }

  if (request.method === 'GET' && response.status === 200) recordHit(env, waitUntil, variant);
  response.headers.set('x-ab-variant', variant);
  if (setCookie) response.headers.append('set-cookie', setCookie);
  return response;
};
