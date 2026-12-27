-- A/B homepage variant attributed to each booking (control | a | b | NULL).
-- Stored on the appointment itself so conversion tracking does not depend on
-- analytics consent (events are consent-gated; bookings are operational data).
ALTER TABLE appointments ADD COLUMN ab_variant TEXT;
CREATE INDEX IF NOT EXISTS idx_appointments_ab ON appointments(ab_variant, created_at);
