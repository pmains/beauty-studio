-- ============================================================
-- Customer Intelligence schema v1 (Cloudflare D1 / SQLite)
-- Noemi Parrales Beauty Studio
-- Apply with: npx wrangler d1 execute noemi-ci --remote --file=migrations/0001_init.sql
-- ============================================================

PRAGMA foreign_keys = ON;

-- Clickstream identity (pseudonymous)
CREATE TABLE IF NOT EXISTS visitors (
  id TEXT PRIMARY KEY,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  country TEXT,
  locale TEXT,
  device_category TEXT,
  consent_analytics INTEGER NOT NULL DEFAULT 0,
  consent_marketing INTEGER NOT NULL DEFAULT 0,
  consent_updated_at TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  visitor_id TEXT NOT NULL REFERENCES visitors(id),
  started_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  landing_path TEXT,
  referrer TEXT,
  utm_source TEXT,
  utm_medium TEXT,
  utm_campaign TEXT,
  utm_content TEXT,
  utm_term TEXT,
  fbclid TEXT,
  gclid TEXT,
  ttclid TEXT,
  fbp TEXT,
  fbc TEXT,
  device_category TEXT,
  browser_family TEXT,
  language TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_visitor ON sessions(visitor_id, started_at);

-- Canonical event stream (deduplicated by event_id)
CREATE TABLE IF NOT EXISTS events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  schema_version INTEGER NOT NULL,
  occurred_at TEXT NOT NULL,
  received_at TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('browser','server','import')),
  visitor_id TEXT,
  session_id TEXT,
  customer_id TEXT,
  page_path TEXT,
  service TEXT,
  properties_json TEXT,
  consent_analytics INTEGER NOT NULL DEFAULT 0,
  consent_marketing INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_events_occurred ON events(occurred_at);
CREATE INDEX IF NOT EXISTS idx_events_name_occurred ON events(name, occurred_at);
CREATE INDEX IF NOT EXISTS idx_events_visitor ON events(visitor_id, occurred_at);
CREATE INDEX IF NOT EXISTS idx_events_customer ON events(customer_id, occurred_at);

-- Known customers (PII lives here, separated from telemetry)
CREATE TABLE IF NOT EXISTS customers (
  id TEXT PRIMARY KEY,
  display_name TEXT,
  email_normalized TEXT,
  phone_e164 TEXT,
  preferred_contact TEXT,
  acquisition_source TEXT,
  marketing_consent INTEGER NOT NULL DEFAULT 0,
  first_interaction_at TEXT,
  last_interaction_at TEXT,
  lifetime_value_pen REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_customers_phone ON customers(phone_e164);
CREATE INDEX IF NOT EXISTS idx_customers_email ON customers(email_normalized);

-- Identifier mapping (hashed lookups + optional encrypted originals)
CREATE TABLE IF NOT EXISTS customer_identifiers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('email','phone','whatsapp','fbp','fbc','external_id')),
  value_hash TEXT NOT NULL,
  value_encrypted TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (type, value_hash)
);
CREATE INDEX IF NOT EXISTS idx_identifiers_customer ON customer_identifiers(customer_id);

-- Consent history (append-only audit trail)
CREATE TABLE IF NOT EXISTS consents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  visitor_id TEXT,
  customer_id TEXT,
  category TEXT NOT NULL CHECK (category IN ('analytics','marketing')),
  granted INTEGER NOT NULL,
  basis TEXT,
  policy_version TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_consents_visitor ON consents(visitor_id, created_at);

-- Appointments (booking system). One chair => overlapping actives are forbidden below.
CREATE TABLE IF NOT EXISTS appointments (
  id TEXT PRIMARY KEY,
  customer_id TEXT REFERENCES customers(id),
  service TEXT,
  service_item TEXT,
  scheduled_at TEXT NOT NULL,
  duration_minutes INTEGER NOT NULL DEFAULT 60,
  status TEXT NOT NULL DEFAULT 'booked'
    CHECK (status IN ('booked','pending_payment','attended','cancelled','no_show')),
  price_pen REAL,
  payment_status TEXT NOT NULL DEFAULT 'none'
    CHECK (payment_status IN ('none','pending','paid','refunded')),
  payment_method TEXT,
  payment_reference TEXT,
  customer_name TEXT,
  customer_phone_e164 TEXT,
  customer_email TEXT,
  notes TEXT,
  manage_token TEXT NOT NULL UNIQUE,
  created_ip_hash TEXT,
  source_event_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_appointments_scheduled ON appointments(scheduled_at);
CREATE INDEX IF NOT EXISTS idx_appointments_customer ON appointments(customer_id, scheduled_at);
CREATE INDEX IF NOT EXISTS idx_appointments_ip ON appointments(created_ip_hash, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_appointments_slot_active
  ON appointments(scheduled_at)
  WHERE status IN ('booked','pending_payment','attended');

-- Admin-blocked dates (holidays, travel)
CREATE TABLE IF NOT EXISTS blocked_dates (
  date TEXT PRIMARY KEY,
  reason TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS transactions (
  id TEXT PRIMARY KEY,
  customer_id TEXT REFERENCES customers(id),
  appointment_id TEXT REFERENCES appointments(id),
  amount_pen REAL NOT NULL,
  paid_at TEXT NOT NULL,
  method TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_transactions_paid ON transactions(paid_at);

CREATE TABLE IF NOT EXISTS campaigns (
  id TEXT PRIMARY KEY,
  platform TEXT,
  platform_campaign_id TEXT,
  name TEXT,
  objective TEXT,
  started_at TEXT,
  ended_at TEXT,
  metadata_json TEXT
);

CREATE TABLE IF NOT EXISTS attribution (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT,
  customer_id TEXT,
  model TEXT NOT NULL CHECK (model IN ('first_touch','last_non_direct')),
  channel TEXT,
  utm_source TEXT,
  utm_medium TEXT,
  utm_campaign TEXT,
  campaign_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_attribution_customer ON attribution(customer_id, model);

CREATE TABLE IF NOT EXISTS audience_segments (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  definition_json TEXT NOT NULL,
  lookback_days INTEGER,
  exclusion_json,
  platform_targets_json,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audience_members (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  segment_id TEXT NOT NULL REFERENCES audience_segments(id) ON DELETE CASCADE,
  visitor_id TEXT,
  customer_id TEXT,
  entered_at TEXT NOT NULL,
  expires_at TEXT,
  UNIQUE (segment_id, visitor_id, customer_id)
);
CREATE INDEX IF NOT EXISTS idx_audience_expiry ON audience_members(expires_at);

CREATE TABLE IF NOT EXISTS platform_sync (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  platform TEXT NOT NULL,
  audience_ref TEXT NOT NULL,
  segment_id TEXT,
  status TEXT NOT NULL,
  member_count INTEGER,
  last_synced_at TEXT,
  error TEXT
);

CREATE TABLE IF NOT EXISTS event_delivery_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT NOT NULL,
  platform TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('skipped','sent','failed')),
  attempts INTEGER NOT NULL DEFAULT 1,
  response_code INTEGER,
  error TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_delivery_event ON event_delivery_log(event_id);
