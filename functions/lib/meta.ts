// Meta Conversions API adapter (Phase 3). Disabled unless META_CAPI_ENABLED=true and credentials exist.
import { normalizeEmail, normalizePhoneE164, sha256Hex } from '../../shared/normalize.ts';

export interface MetaConfig {
  enabled: boolean;
  pixelId?: string;
  accessToken?: string;
  testEventCode?: string;
  apiVersion: string;
}

export function metaConfigFromEnv(env: Record<string, unknown>): MetaConfig {
  const pixelId = typeof env.META_PIXEL_ID === 'string' && env.META_PIXEL_ID ? env.META_PIXEL_ID : undefined;
  const accessToken = typeof env.META_CAPI_TOKEN === 'string' && env.META_CAPI_TOKEN ? env.META_CAPI_TOKEN : undefined;
  const testEventCode = typeof env.META_TEST_EVENT_CODE === 'string' && env.META_TEST_EVENT_CODE ? env.META_TEST_EVENT_CODE : undefined;
  const flag = String(env.META_CAPI_ENABLED ?? '').toLowerCase() === 'true';
  return { enabled: flag && Boolean(pixelId && accessToken), pixelId, accessToken, testEventCode, apiVersion: 'v21.0' };
}

export interface MetaUserInput {
  email?: string;
  phone?: string;
  externalId?: string;
  fbp?: string;
  fbc?: string;
  clientIp?: string;
  clientUserAgent?: string;
}

/** Build hashed user_data. Only pass values the visitor consented to share. */
export async function buildMetaUserData(input: MetaUserInput): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  if (input.email) {
    const email = normalizeEmail(input.email);
    if (email) out.em = await sha256Hex(email);
  }
  if (input.phone) {
    const phone = normalizePhoneE164(input.phone);
    if (phone) out.ph = await sha256Hex(phone.replace(/^\+/, ''));
  }
  if (input.externalId) out.external_id = await sha256Hex(input.externalId);
  if (input.fbp) out.fbp = input.fbp;
  if (input.fbc) out.fbc = input.fbc;
  if (input.clientIp) out.client_ip_address = input.clientIp;
  if (input.clientUserAgent) out.client_user_agent = input.clientUserAgent.slice(0, 500);
  return out;
}

export interface MetaEventInput {
  eventName: string;
  eventId: string;
  eventTime: number; // unix seconds
  eventSourceUrl?: string;
  userData: Record<string, string>;
  customData?: Record<string, unknown>;
}

export type MetaSendResult =
  | { status: 'skipped' }
  | { status: 'sent' | 'failed'; code: number; error?: string };

export async function sendMetaEvent(cfg: MetaConfig, input: MetaEventInput): Promise<MetaSendResult> {
  if (!cfg.enabled || !cfg.pixelId || !cfg.accessToken) return { status: 'skipped' };
  const body: Record<string, unknown> = {
    data: [{
      event_name: input.eventName,
      event_time: input.eventTime,
      event_id: input.eventId,
      action_source: 'website',
      ...(input.eventSourceUrl ? { event_source_url: input.eventSourceUrl } : {}),
      user_data: input.userData,
      ...(input.customData ? { custom_data: input.customData } : {}),
    }],
  };
  if (cfg.testEventCode) body.test_event_code = cfg.testEventCode;
  try {
    const res = await fetch(
      `https://graph.facebook.com/${cfg.apiVersion}/${cfg.pixelId}/events`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${cfg.accessToken}`,
        },
        body: JSON.stringify(body),
      },
    );
    if (!res.ok) {
      let error = '';
      try { error = (await res.text()).slice(0, 300); } catch { /* ignore */ }
      return { status: 'failed', code: res.status, error };
    }
    return { status: 'sent', code: res.status };
  } catch (err) {
    return { status: 'failed', code: 0, error: String(err).slice(0, 300) };
  }
}
