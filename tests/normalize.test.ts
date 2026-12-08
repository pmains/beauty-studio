import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeEmail, normalizePhoneE164, sha256Hex, coarseDeviceCategory } from '../shared/normalize.ts';

test('normalizes Peruvian phone formats to E.164', () => {
  assert.equal(normalizePhoneE164('986448568'), '+51986448568');
  assert.equal(normalizePhoneE164('+51 986 448 568'), '+51986448568');
  assert.equal(normalizePhoneE164('0051 986448568'), '+51986448568');
  assert.equal(normalizePhoneE164('+34 649 15 63 10'), '+34649156310');
  assert.equal(normalizePhoneE164('123'), null);
});

test('normalizes email addresses and rejects invalid input', () => {
  assert.equal(normalizeEmail('  Noemi.Parrales@Hotmail.com '), 'noemi.parrales@hotmail.com');
  assert.equal(normalizeEmail('not-an-email'), null);
});

test('sha256Hex matches known vector', async () => {
  assert.equal(
    await sha256Hex('abc'),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  );
});

test('coarse device category', () => {
  assert.equal(coarseDeviceCategory('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)'), 'mobile');
  assert.equal(coarseDeviceCategory('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)'), 'tablet');
  assert.equal(coarseDeviceCategory('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)'), 'desktop');
});
