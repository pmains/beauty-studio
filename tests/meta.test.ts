import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMetaUserData, metaConfigFromEnv, sendMetaEvent } from '../functions/lib/meta.ts';
import { sha256Hex } from '../shared/normalize.ts';

test('Meta config stays disabled without full credentials', () => {
  assert.equal(metaConfigFromEnv({}).enabled, false);
  assert.equal(metaConfigFromEnv({ META_CAPI_ENABLED: 'true', META_PIXEL_ID: '1' }).enabled, false);
  assert.equal(
    metaConfigFromEnv({ META_CAPI_ENABLED: 'true', META_PIXEL_ID: '1', META_CAPI_TOKEN: 't' }).enabled,
    true,
  );
  assert.equal(
    metaConfigFromEnv({ META_CAPI_ENABLED: 'false', META_PIXEL_ID: '1', META_CAPI_TOKEN: 't' }).enabled,
    false,
  );
});

test('Meta user data hashes email, phone and external id; passes fbp through', async () => {
  const data = await buildMetaUserData({
    email: 'Noemi@Example.com ',
    phone: '986448568',
    externalId: 'visitor-1',
    fbp: 'fb.1.123.456',
  });
  assert.equal(data.em, await sha256Hex('noemi@example.com'));
  assert.equal(data.ph, await sha256Hex('51986448568'));
  assert.equal(data.external_id, await sha256Hex('visitor-1'));
  assert.equal(data.fbp, 'fb.1.123.456');
  assert.equal(data.email, undefined);
});

test('sendMetaEvent is a no-op when disabled', async () => {
  const result = await sendMetaEvent(
    { enabled: false, apiVersion: 'v21.0' },
    { eventName: 'PageView', eventId: 'e1', eventTime: 1, userData: {} },
  );
  assert.deepEqual(result, { status: 'skipped' });
});
