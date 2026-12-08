import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BROWSER_EVENT_NAMES,
  SERVER_EVENT_NAMES,
  isValidEventName,
  sanitizeProps,
  validateBrowserEvent,
} from '../shared/events.ts';

const UUID = '123e4567-e89b-42d3-a456-426614174000';
const now = Date.parse('2026-12-03T16:00:00.000Z');

test('taxonomy: server-only events are not browser-allowed', () => {
  assert.ok(BROWSER_EVENT_NAMES.includes('page_view'));
  assert.ok(!BROWSER_EVENT_NAMES.includes('booking_complete'));
  assert.ok(SERVER_EVENT_NAMES.includes('appointment_attended'));
  assert.ok(isValidEventName('whatsapp_click', 'browser'));
  assert.ok(!isValidEventName('purchase', 'browser'));
  assert.ok(!isValidEventName('made_up_event', 'browser'));
});

test('validateBrowserEvent accepts a well-formed event', () => {
  const result = validateBrowserEvent({
    eventId: UUID,
    name: 'service_view',
    ts: '2026-12-03T15:59:00.000Z',
    page: '/manicura/',
    props: { service: 'manicura' },
  }, now);
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.value.name, 'service_view');
    assert.deepEqual(result.value.props, { service: 'manicura' });
  }
});

test('validateBrowserEvent rejects bad ids, names and stale timestamps', () => {
  assert.equal(validateBrowserEvent({ eventId: 'nope', name: 'page_view', ts: new Date(now).toISOString() }, now).ok, false);
  assert.equal(validateBrowserEvent({ eventId: UUID, name: 'purchase', ts: new Date(now).toISOString() }, now).ok, false);
  assert.equal(validateBrowserEvent({ eventId: UUID, name: 'page_view', ts: '2026-12-01T00:00:00.000Z' }, now).ok, false);
});

test('sanitizeProps drops PII-shaped keys and values, caps size', () => {
  const props = sanitizeProps({
    service: 'manicura',
    email: 'a@b.com',
    note: 'write me at a@b.com',
    nested: { evil: true },
    long: 'x'.repeat(500),
    ok_number: 3,
  });
  assert.deepEqual(props, { service: 'manicura', ok_number: 3 });
  const many = sanitizeProps(Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`k${i}`, i])));
  assert.equal(Object.keys(many).length, 20);
});
