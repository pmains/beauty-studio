// Cloudflare Turnstile server-side verification (bot protection).
export interface TurnstileEnv {
  TURNSTILE_SECRET_KEY?: string;
  TURNSTILE_BYPASS?: string;
}

export async function verifyTurnstile(
  env: TurnstileEnv,
  token: string | undefined,
  remoteIp?: string,
): Promise<'ok' | 'failed' | 'misconfigured'> {
  if (env.TURNSTILE_BYPASS === 'true') return 'ok';
  if (!env.TURNSTILE_SECRET_KEY) return 'misconfigured';
  if (!token) return 'failed';
  try {
    const body = new URLSearchParams();
    body.set('secret', env.TURNSTILE_SECRET_KEY);
    body.set('response', token.slice(0, 2048));
    if (remoteIp) body.set('remoteip', remoteIp);
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body,
    });
    if (!res.ok) return 'failed';
    const data = (await res.json()) as { success?: boolean };
    return data.success === true ? 'ok' : 'failed';
  } catch {
    return 'failed';
  }
}
