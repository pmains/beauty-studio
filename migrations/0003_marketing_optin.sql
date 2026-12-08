-- Optional marketing consent captured at booking time (separate from service-processing consent).
ALTER TABLE appointments ADD COLUMN marketing_opt_in INTEGER NOT NULL DEFAULT 0;
