-- Anonymous landing-page counters (server-side, aggregate, no cookies or identifiers).
-- Written by functions/_middleware.ts on each successful GET of the homepage or an A/B alternate.
CREATE TABLE IF NOT EXISTS page_hits (
  day TEXT NOT NULL,        -- UTC date, YYYY-MM-DD
  landing TEXT NOT NULL,    -- 'control' | 'a' | 'b': the variant served
  hits INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, landing)
);
