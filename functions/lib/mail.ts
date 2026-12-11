// Generic signed mail relay client (shared by bookings and the contact form).
export interface MailEnv {
  NOTIFY_WEBHOOK_URL?: string;
  NOTIFY_WEBHOOK_SECRET?: string;
}

export type MailResult = 'sent' | 'failed' | 'skipped';

export async function sendRelayEmail(
  env: MailEnv,
  to: string[],
  subject: string,
  text: string,
): Promise<MailResult> {
  if (!env.NOTIFY_WEBHOOK_URL || !env.NOTIFY_WEBHOOK_SECRET) return 'skipped';
  try {
    const body = JSON.stringify({ to, subject, text });
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(env.NOTIFY_WEBHOOK_SECRET),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(timestamp + '.' + body));
    const signature = Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, '0')).join('');
    const res = await fetch(env.NOTIFY_WEBHOOK_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-notify-timestamp': timestamp,
        'x-notify-signature': 'v1=' + signature,
      },
      body,
    });
    if (!res.ok) {
      console.error('mail: relay rejected', res.status, (await res.text()).slice(0, 200));
      return 'failed';
    }
    return 'sent';
  } catch (err) {
    console.error('mail: relay failed', String(err).slice(0, 200));
    return 'failed';
  }
}
