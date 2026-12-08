// Small HTTP helpers shared by booking endpoints.

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

export function originAllowed(request: Request, extra?: string): boolean {
  const origin = request.headers.get('Origin');
  if (!origin) return true;
  try {
    const o = new URL(origin);
    if (o.hostname === 'localhost' || o.hostname === '127.0.0.1') return true;
    // Private-network origins used by local previews and tunnels (dev only; not production domains).
    if (o.hostname.endsWith('.ts.net') || o.hostname.endsWith('.local') || o.hostname.endsWith('.trycloudflare.com')) return true;
    if (extra && o.origin === extra) return true;
    // Proxies (preview portals, tunnels) may rewrite the internal URL; compare against the
    // forwarded Host header first, then the request URL, ignoring scheme differences.
    const hostHeader = (request.headers.get('host') ?? '').toLowerCase();
    if (hostHeader && o.host.toLowerCase() === hostHeader) return true;
    const self = new URL(request.url);
    if (o.host === self.host || o.hostname === self.hostname) return true;
    return false;
  } catch {
    return false;
  }
}

export function clientIp(request: Request): string | undefined {
  return request.headers.get('CF-Connecting-IP') ?? request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
}

export function bearer(request: Request): string {
  const header = request.headers.get('Authorization') ?? '';
  return header.startsWith('Bearer ') ? header.slice(7) : '';
}
